const path = require('path');
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const { SiemensClient } = require('./src/siemens-client.js');

const PLC_CONFIG = {
  connection: {
    host: process.env.PLC_HOST || '127.0.0.1',
    rack: Number.parseInt(process.env.PLC_RACK || '0', 10),
    slot: Number.parseInt(process.env.PLC_SLOT || '1', 10),
  },
  analogTag: {
    dbNumber: Number.parseInt(process.env.PLC_ANALOG_DB || '1', 10),
    byteOffset: Number.parseInt(process.env.PLC_ANALOG_OFFSET || '0', 10),
    dataType: process.env.PLC_ANALOG_TYPE || 'REAL',
  },
  booleanTags: {
    start: {
      dbNumber: Number.parseInt(process.env.PLC_DIGITAL_DB || '1', 10),
      byteOffset: Number.parseInt(process.env.PLC_START_BYTE || '4', 10),
      bitOffset: Number.parseInt(process.env.PLC_START_BIT || '0', 10),
    },
    stop: {
      dbNumber: Number.parseInt(process.env.PLC_DIGITAL_DB || '1', 10),
      byteOffset: Number.parseInt(process.env.PLC_STOP_BYTE || '4', 10),
      bitOffset: Number.parseInt(process.env.PLC_STOP_BIT || '1', 10),
    },
    emergencyStop: {
      dbNumber: Number.parseInt(process.env.PLC_DIGITAL_DB || '1', 10),
      byteOffset: Number.parseInt(process.env.PLC_EMERGENCY_BYTE || '4', 10),
      bitOffset: Number.parseInt(process.env.PLC_EMERGENCY_BIT || '2', 10),
    },
  },
  pollIntervalMs: Number.parseInt(process.env.PLC_POLL_INTERVAL || '1000', 10),
};

let mainWindow;
const siemensClient = new SiemensClient(PLC_CONFIG);

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1024,
    height: 768,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function forwardStatus(payload) {
  if (!mainWindow) {
    return;
  }
  mainWindow.webContents.send('plc:status', payload);
}

function forwardAnalogValue(payload) {
  if (!mainWindow) {
    return;
  }
  mainWindow.webContents.send('plc:analog-value', payload);
}

async function initializePlc() {
  try {
    await siemensClient.connect();
  } catch (error) {
    forwardStatus({
      connected: false,
      simulation: siemensClient.isSimulation(),
      message: error.message,
    });

    if (mainWindow) {
      dialog.showErrorBox('Error de conexión', error.message);
    }
  }
}

app.whenReady().then(async () => {
  createWindow();

  siemensClient.on('status', forwardStatus);
  siemensClient.on('analog-value', forwardAnalogValue);
  siemensClient.on('error', (error) => {
    forwardStatus({
      connected: false,
      simulation: siemensClient.isSimulation(),
      message: error.message,
    });
  });

  await initializePlc();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  siemensClient.disconnect();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

ipcMain.handle('plc:set-command', async (_event, command) => {
  const { type, value } = command;
  switch (type) {
    case 'start':
      await siemensClient.writeStart(Boolean(value ?? true));
      break;
    case 'stop':
      await siemensClient.writeStop(Boolean(value ?? true));
      break;
    case 'emergencyStop':
      await siemensClient.writeEmergencyStop(Boolean(value ?? true));
      break;
    case 'analog':
      if (typeof value !== 'number' || Number.isNaN(value)) {
        throw new Error('Valor analógico inválido');
      }
      await siemensClient.writeAnalogValue(value);
      break;
    default:
      throw new Error(`Comando desconocido: ${type}`);
  }

  return { success: true };
});

ipcMain.handle('plc:request-analog-value', async () => {
  const value = await siemensClient.readAnalogValue();
  const payload = {
    value,
    timestamp: new Date().toISOString(),
    source: siemensClient.isSimulation() ? 'simulation' : 'plc',
  };
  forwardAnalogValue(payload);
  return payload;
});
