const { EventEmitter } = require('events');

class SiemensClient extends EventEmitter {
  constructor(config) {
    super();
    this.config = config;
    this.pollInterval = config.pollIntervalMs ?? 1000;
    this.client = null;
    this.snap7 = null;
    this.pollingTimer = null;
    this.simulation = false;
    this.simulatedAnalogValue = 0;
    this.simulatedBits = {
      start: false,
      stop: false,
      emergencyStop: false,
    };
  }

  isSimulation() {
    return this.simulation;
  }

  async connect() {
    if (this.client || this.simulation) {
      return;
    }

    try {
      // eslint-disable-next-line global-require
      const snap7Module = require('node-snap7');
      this.snap7 = snap7Module;
      this.client = new snap7Module.S7Client();
    } catch (error) {
      this.simulation = true;
      this.emit('status', {
        connected: false,
        simulation: true,
        message: 'node-snap7 no disponible, ejecutando en modo simulación',
        error,
      });
      this.startSimulation();
      return;
    }

    const { host, rack, slot } = this.config.connection;

    await new Promise((resolve, reject) => {
      this.client.ConnectTo(host, rack, slot, (errCode) => {
        if (errCode !== 0) {
          const errorText = this.client.ErrorText(errCode) || `Error ${errCode}`;
          reject(new Error(`No se pudo conectar con el PLC: ${errorText}`));
          return;
        }

        this.emit('status', {
          connected: true,
          simulation: false,
          message: 'Conexión establecida con el PLC',
        });
        resolve();
      });
    });

    this.startPolling();
  }

  disconnect() {
    if (this.pollingTimer) {
      clearInterval(this.pollingTimer);
      this.pollingTimer = null;
    }

    if (this.client && this.client.Connected()) {
      this.client.Disconnect();
    }

    this.client = null;
  }

  async writeStart(value) {
    await this.writeBooleanTag('start', value);
  }

  async writeStop(value) {
    await this.writeBooleanTag('stop', value);
  }

  async writeEmergencyStop(value) {
    await this.writeBooleanTag('emergencyStop', value);
  }

  async writeAnalogValue(value) {
    if (this.simulation) {
      this.simulatedAnalogValue = value;
      this.emitAnalogValue(value, 'simulation');
      return;
    }

    if (!this.client || !this.snap7) {
      throw new Error('Cliente Snap7 no inicializado');
    }

    const { analogTag } = this.config;
    const buffer = this.encodeAnalogValue(value, analogTag.dataType);

    await new Promise((resolve, reject) => {
      this.client.DBWrite(analogTag.dbNumber, analogTag.byteOffset, buffer.length, buffer, (errCode) => {
        if (errCode !== 0) {
          const errorText = this.client.ErrorText(errCode) || `Error ${errCode}`;
          reject(new Error(`No se pudo escribir el valor analógico: ${errorText}`));
          return;
        }
        resolve();
      });
    });
  }

  async readAnalogValue() {
    if (this.simulation) {
      return this.simulatedAnalogValue;
    }

    if (!this.client || !this.snap7) {
      throw new Error('Cliente Snap7 no inicializado');
    }

    const { analogTag } = this.config;
    const byteLength = this.getAnalogByteLength(analogTag.dataType);
    const buffer = Buffer.alloc(byteLength);

    await new Promise((resolve, reject) => {
      this.client.DBRead(analogTag.dbNumber, analogTag.byteOffset, byteLength, buffer, (errCode) => {
        if (errCode !== 0) {
          const errorText = this.client.ErrorText(errCode) || `Error ${errCode}`;
          reject(new Error(`No se pudo leer el valor analógico: ${errorText}`));
          return;
        }
        resolve();
      });
    });

    return this.decodeAnalogValue(buffer, analogTag.dataType);
  }

  startPolling() {
    if (this.pollingTimer) {
      return;
    }

    this.pollingTimer = setInterval(async () => {
      try {
        const value = await this.readAnalogValue();
        this.emitAnalogValue(value, this.simulation ? 'simulation' : 'plc');
      } catch (error) {
        this.emit('error', error);
      }
    }, this.pollInterval);
  }

  startSimulation() {
    if (this.pollingTimer) {
      clearInterval(this.pollingTimer);
    }

    this.pollingTimer = setInterval(() => {
      const delta = (Math.random() - 0.5) * 0.5;
      this.simulatedAnalogValue = Math.max(0, this.simulatedAnalogValue + delta);
      this.emitAnalogValue(this.simulatedAnalogValue, 'simulation');
    }, this.pollInterval);
  }

  async writeBooleanTag(tagName, value) {
    if (this.simulation) {
      this.simulatedBits[tagName] = value;
      this.emit('digital-write', { tag: tagName, value, simulation: true });
      return;
    }

    if (!this.client || !this.snap7) {
      throw new Error('Cliente Snap7 no inicializado');
    }

    const tagConfig = this.config.booleanTags[tagName];
    const dbNumber = tagConfig.dbNumber ?? this.config.analogTag.dbNumber;
    const byteLength = 1;
    const buffer = Buffer.alloc(byteLength);

    await new Promise((resolve, reject) => {
      this.client.DBRead(dbNumber, tagConfig.byteOffset, byteLength, buffer, (errCode) => {
        if (errCode !== 0) {
          const errorText = this.client.ErrorText(errCode) || `Error ${errCode}`;
          reject(new Error(`No se pudo leer la memoria para ${tagName}: ${errorText}`));
          return;
        }
        resolve();
      });
    });

    const updatedByte = this.applyBitValue(buffer.readUInt8(0), tagConfig.bitOffset, value);
    const writeBuffer = Buffer.from([updatedByte]);

    await new Promise((resolve, reject) => {
      this.client.DBWrite(dbNumber, tagConfig.byteOffset, writeBuffer.length, writeBuffer, (errCode) => {
        if (errCode !== 0) {
          const errorText = this.client.ErrorText(errCode) || `Error ${errCode}`;
          reject(new Error(`No se pudo escribir ${tagName}: ${errorText}`));
          return;
        }
        this.emit('digital-write', { tag: tagName, value, simulation: false });
        resolve();
      });
    });
  }

  encodeAnalogValue(value, dataType) {
    const buffer = Buffer.alloc(this.getAnalogByteLength(dataType));

    if (dataType === 'REAL') {
      buffer.writeFloatBE(value, 0);
    } else if (dataType === 'DINT') {
      buffer.writeInt32BE(Math.trunc(value), 0);
    } else {
      buffer.writeInt16BE(Math.trunc(value), 0);
    }

    return buffer;
  }

  decodeAnalogValue(buffer, dataType) {
    if (dataType === 'REAL') {
      return buffer.readFloatBE(0);
    }

    if (dataType === 'DINT') {
      return buffer.readInt32BE(0);
    }

    return buffer.readInt16BE(0);
  }

  getAnalogByteLength(dataType) {
    switch (dataType) {
      case 'REAL':
      case 'DINT':
        return 4;
      case 'INT':
      default:
        return 2;
    }
  }

  applyBitValue(byteValue, bitOffset, bitValue) {
    const mask = 1 << bitOffset;
    if (bitValue) {
      return byteValue | mask;
    }
    return byteValue & ~mask;
  }

  emitAnalogValue(value, source) {
    this.emit('analog-value', {
      value,
      timestamp: new Date().toISOString(),
      source,
    });
  }
}

module.exports = {
  SiemensClient,
};
