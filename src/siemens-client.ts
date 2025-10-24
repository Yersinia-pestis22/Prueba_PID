import { EventEmitter } from 'events';

export type AnalogDataType = 'REAL' | 'INT' | 'DINT';

export interface ConnectionConfig {
  host: string;
  port?: number;
  rack: number;
  slot: number;
}

export interface AnalogTagConfig {
  dbNumber: number;
  byteOffset: number;
  dataType: AnalogDataType;
}

export interface BooleanTagConfig {
  dbNumber?: number;
  byteOffset: number;
  bitOffset: number;
}

export interface SiemensClientConfig {
  connection: ConnectionConfig;
  analogTag: AnalogTagConfig;
  booleanTags: {
    start: BooleanTagConfig;
    stop: BooleanTagConfig;
    emergencyStop: BooleanTagConfig;
  };
  pollIntervalMs?: number;
}

export interface AnalogValuePayload {
  value: number;
  timestamp: string;
  source: 'plc' | 'simulation';
}

export interface StatusPayload {
  connected: boolean;
  simulation: boolean;
  message?: string;
}

type Snap7Module = {
  S7Client: new () => Snap7Client;
  areas: {
    DB: number;
  };
  wordLen: {
    Real: number;
    Int: number;
    DInt: number;
    Byte: number;
  };
};

type Snap7Client = {
  ConnectTo(host: string, rack: number, slot: number, callback: (errCode: number) => void): void;
  Disconnect(): void;
  Connected(): boolean;
  DBRead(dbNumber: number, start: number, size: number, buffer: Buffer, callback: (errCode: number) => void): void;
  DBWrite(dbNumber: number, start: number, size: number, buffer: Buffer, callback: (errCode: number) => void): void;
  ErrorText(errorCode: number): string;
};

export class SiemensClient extends EventEmitter {
  private readonly config: SiemensClientConfig;
  private readonly pollInterval: number;
  private client: Snap7Client | null = null;
  private snap7: Snap7Module | null = null;
  private pollingTimer: NodeJS.Timeout | null = null;
  private simulation = false;
  private simulatedAnalogValue = 0;
  private simulatedBits: Record<string, boolean> = {
    start: false,
    stop: false,
    emergencyStop: false,
  };

  public constructor(config: SiemensClientConfig) {
    super();
    this.config = config;
    this.pollInterval = config.pollIntervalMs ?? 1000;
  }

  public get isSimulation(): boolean {
    return this.simulation;
  }

  public async connect(): Promise<void> {
    if (this.client || this.simulation) {
      return;
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const snap7Module: Snap7Module = require('node-snap7');
      this.snap7 = snap7Module;
      this.client = new snap7Module.S7Client();
    } catch (error) {
      this.simulation = true;
      this.emit('status', {
        connected: false,
        simulation: true,
        message: 'node-snap7 no disponible, ejecutando en modo simulación',
      } satisfies StatusPayload);
      this.startSimulation();
      return;
    }

    const { host, rack, slot } = this.config.connection;

    await new Promise<void>((resolve, reject) => {
      this.client?.ConnectTo(host, rack, slot, (errCode: number) => {
        if (errCode !== 0) {
          const errorText = this.client?.ErrorText(errCode) ?? `Error ${errCode}`;
          reject(new Error(`No se pudo conectar con el PLC: ${errorText}`));
          return;
        }

        this.emit('status', {
          connected: true,
          simulation: false,
          message: 'Conexión establecida con el PLC',
        } satisfies StatusPayload);
        resolve();
      });
    });

    this.startPolling();
  }

  public disconnect(): void {
    if (this.pollingTimer) {
      clearInterval(this.pollingTimer);
      this.pollingTimer = null;
    }

    if (this.client?.Connected()) {
      this.client.Disconnect();
    }

    this.client = null;
  }

  public async writeStart(value: boolean): Promise<void> {
    await this.writeBooleanTag('start', value);
  }

  public async writeStop(value: boolean): Promise<void> {
    await this.writeBooleanTag('stop', value);
  }

  public async writeEmergencyStop(value: boolean): Promise<void> {
    await this.writeBooleanTag('emergencyStop', value);
  }

  public async writeAnalogValue(value: number): Promise<void> {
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

    await new Promise<void>((resolve, reject) => {
      this.client?.DBWrite(analogTag.dbNumber, analogTag.byteOffset, buffer.length, buffer, (errCode: number) => {
        if (errCode !== 0) {
          const errorText = this.client?.ErrorText(errCode) ?? `Error ${errCode}`;
          reject(new Error(`No se pudo escribir el valor analógico: ${errorText}`));
          return;
        }
        resolve();
      });
    });
  }

  public async readAnalogValue(): Promise<number> {
    if (this.simulation) {
      return this.simulatedAnalogValue;
    }

    if (!this.client || !this.snap7) {
      throw new Error('Cliente Snap7 no inicializado');
    }

    const { analogTag } = this.config;
    const byteLength = this.getAnalogByteLength(analogTag.dataType);
    const buffer = Buffer.alloc(byteLength);

    await new Promise<void>((resolve, reject) => {
      this.client?.DBRead(analogTag.dbNumber, analogTag.byteOffset, byteLength, buffer, (errCode: number) => {
        if (errCode !== 0) {
          const errorText = this.client?.ErrorText(errCode) ?? `Error ${errCode}`;
          reject(new Error(`No se pudo leer el valor analógico: ${errorText}`));
          return;
        }
        resolve();
      });
    });

    return this.decodeAnalogValue(buffer, analogTag.dataType);
  }

  private startPolling(): void {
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

  private startSimulation(): void {
    if (this.pollingTimer) {
      clearInterval(this.pollingTimer);
    }

    this.pollingTimer = setInterval(() => {
      const delta = (Math.random() - 0.5) * 0.5;
      this.simulatedAnalogValue = Math.max(0, this.simulatedAnalogValue + delta);
      this.emitAnalogValue(this.simulatedAnalogValue, 'simulation');
    }, this.pollInterval);
  }

  private async writeBooleanTag(tagName: keyof SiemensClientConfig['booleanTags'], value: boolean): Promise<void> {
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

    await new Promise<void>((resolve, reject) => {
      this.client?.DBRead(dbNumber, tagConfig.byteOffset, byteLength, buffer, (errCode: number) => {
        if (errCode !== 0) {
          const errorText = this.client?.ErrorText(errCode) ?? `Error ${errCode}`;
          reject(new Error(`No se pudo leer la memoria para ${tagName}: ${errorText}`));
          return;
        }
        resolve();
      });
    });

    const updatedByte = this.applyBitValue(buffer.readUInt8(0), tagConfig.bitOffset, value);
    const writeBuffer = Buffer.from([updatedByte]);

    await new Promise<void>((resolve, reject) => {
      this.client?.DBWrite(dbNumber, tagConfig.byteOffset, writeBuffer.length, writeBuffer, (errCode: number) => {
        if (errCode !== 0) {
          const errorText = this.client?.ErrorText(errCode) ?? `Error ${errCode}`;
          reject(new Error(`No se pudo escribir ${tagName}: ${errorText}`));
          return;
        }
        this.emit('digital-write', { tag: tagName, value, simulation: false });
        resolve();
      });
    });
  }

  private encodeAnalogValue(value: number, dataType: AnalogDataType): Buffer {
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

  private decodeAnalogValue(buffer: Buffer, dataType: AnalogDataType): number {
    if (dataType === 'REAL') {
      return buffer.readFloatBE(0);
    }

    if (dataType === 'DINT') {
      return buffer.readInt32BE(0);
    }

    return buffer.readInt16BE(0);
  }

  private getAnalogByteLength(dataType: AnalogDataType): number {
    switch (dataType) {
      case 'REAL':
      case 'DINT':
        return 4;
      case 'INT':
      default:
        return 2;
    }
  }

  private applyBitValue(byteValue: number, bitOffset: number, bitValue: boolean): number {
    const mask = 1 << bitOffset;
    if (bitValue) {
      return byteValue | mask;
    }
    return byteValue & ~mask;
  }

  private emitAnalogValue(value: number, source: 'plc' | 'simulation'): void {
    const payload: AnalogValuePayload = {
      value,
      timestamp: new Date().toISOString(),
      source,
    };

    this.emit('analog-value', payload);
  }
}
