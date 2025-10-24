const startButton = document.getElementById('btn-start');
const stopButton = document.getElementById('btn-stop');
const emergencyButton = document.getElementById('btn-emergency');
const readAnalogButton = document.getElementById('btn-read-analog');
const writeAnalogButton = document.getElementById('btn-write-analog');
const analogValueElement = document.getElementById('analog-value');
const analogTimestampElement = document.getElementById('analog-timestamp');
const analogInput = document.getElementById('analog-input');
const statusIndicator = document.getElementById('status-indicator');
const statusText = document.getElementById('status-text');
const simulationBadge = document.getElementById('simulation-badge');

function updateStatus({ connected, simulation, message }) {
  if (connected) {
    statusIndicator.classList.add('online');
    statusText.textContent = message || 'Conectado con PLC';
  } else {
    statusIndicator.classList.remove('online');
    statusText.textContent = message || 'Sin conexión';
  }

  if (simulation) {
    simulationBadge.hidden = false;
  } else {
    simulationBadge.hidden = true;
  }
}

function formatAnalogValue(value) {
  return Number.parseFloat(value).toFixed(2);
}

function updateAnalogValue({ value, timestamp, source }) {
  analogValueElement.textContent = formatAnalogValue(value);
  const date = timestamp ? new Date(timestamp) : new Date();
  const formatted = `${date.toLocaleString()} · ${source === 'simulation' ? 'Simulación' : 'PLC'}`;
  analogTimestampElement.textContent = formatted;
  analogInput.value = value;
}

async function sendCommand(type, value) {
  try {
    await window.plc.sendCommand({ type, value });
  } catch (error) {
    console.error(`Error al enviar comando ${type}:`, error);
    alert(error.message);
  }
}

startButton.addEventListener('click', () => sendCommand('start', true));
stopButton.addEventListener('click', () => sendCommand('stop', true));
emergencyButton.addEventListener('click', () => sendCommand('emergencyStop', true));

readAnalogButton.addEventListener('click', async () => {
  try {
    const payload = await window.plc.requestAnalogValue();
    updateAnalogValue(payload);
  } catch (error) {
    console.error('Error al leer el valor analógico:', error);
    alert(error.message);
  }
});

writeAnalogButton.addEventListener('click', async () => {
  const value = Number.parseFloat(analogInput.value);
  if (Number.isNaN(value)) {
    alert('Introduce un valor numérico válido.');
    return;
  }
  await sendCommand('analog', value);
});

window.plc.onAnalogValue(updateAnalogValue);
window.plc.onStatus(updateStatus);

// Solicitar la primera lectura al cargar
window.addEventListener('DOMContentLoaded', () => {
  window.plc.requestAnalogValue().catch((error) => {
    console.error('No se pudo obtener la lectura inicial:', error);
  });
});
