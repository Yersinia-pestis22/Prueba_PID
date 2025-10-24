# Prueba PID con Electron y Siemens

Aplicación de escritorio basada en Electron que expone un panel de control con botones de Marcha, Paro y Paro de emergencia, además de monitorización y escritura de una señal analógica en un PLC Siemens (TIA Portal/PLCSim Advance).

## Requisitos

- Node.js 18 o superior.
- Dependencias NPM:
  - `electron`
  - `node-snap7` (para comunicación directa con TIA Portal/PLCSim Advance).
- Acceso a un proyecto de TIA Portal con PLCSim Advance o un PLC físico accesible desde el equipo donde se ejecuta la aplicación.

> **Nota:** En este entorno no se pudo descargar las dependencias desde el registro de NPM debido a restricciones (código HTTP 403). Al preparar el entorno real asegúrate de ejecutar `npm install` para instalar `electron` y `node-snap7`.

## Instalación

```bash
npm install
```

## Scripts

- `npm start`: Inicia la aplicación Electron (`electron .`).

## Estructura del proyecto

```
├── main.js                # Proceso principal de Electron
├── preload.js             # Context bridge para exponer la API segura al renderer
├── renderer/
│   ├── index.html         # Interfaz de usuario
│   └── renderer.js        # Lógica del renderer
├── src/
│   ├── siemens-client.js  # Cliente Snap7 en JavaScript ejecutable
│   └── siemens-client.ts  # Versión TypeScript con tipos y documentación
└── package.json
```

## Configuración del enlace con TIA Portal / PLCSim Advance

La aplicación utiliza `node-snap7` para comunicarse con el PLC. El archivo `main.js` lee la configuración de conexión a través de variables de entorno o valores por defecto.

### Conexión

| Variable de entorno      | Descripción                                         | Valor por defecto |
|--------------------------|-----------------------------------------------------|-------------------|
| `PLC_HOST`               | IP del PLC o del runtime de PLCSim Advance          | `127.0.0.1`       |
| `PLC_RACK`               | Número de rack del PLC                              | `0`               |
| `PLC_SLOT`               | Número de slot (CPU)                                | `1`               |
| `PLC_POLL_INTERVAL`      | Intervalo de lectura en milisegundos                | `1000`            |

### Datos de proceso

| Variable de entorno         | Uso                                                | Valor por defecto | Descripción                                                                 |
|-----------------------------|----------------------------------------------------|-------------------|-----------------------------------------------------------------------------|
| `PLC_ANALOG_DB`             | DB que contiene la variable analógica              | `1`               | DB número `PLC_ANALOG_DB`                                                   |
| `PLC_ANALOG_OFFSET`         | Desplazamiento (byte) de la variable analógica     | `0`               | `DB{PLC_ANALOG_DB}.DBD{offset}` si el tipo es REAL / DINT, `DBW` si es INT   |
| `PLC_ANALOG_TYPE`           | Tipo de dato de la variable analógica (`REAL`, `INT`, `DINT`) | `REAL` | Determina el modo de codificación/decodificación                            |
| `PLC_DIGITAL_DB`            | DB base para las señales de marcha/paro             | `1`               | Se puede cambiar individualmente por señal con variables específicas        |
| `PLC_START_BYTE` / `BIT`    | Byte y bit para la señal de Marcha                 | `4` / `0`         | Escribe/lee `DB{PLC_DIGITAL_DB}.DBX{byte}.{bit}`                             |
| `PLC_STOP_BYTE` / `BIT`     | Byte y bit para la señal de Paro                   | `4` / `1`         |                                                                             |
| `PLC_EMERGENCY_BYTE` / `BIT`| Byte y bit para la señal de Paro de emergencia     | `4` / `2`         |                                                                             |

Puedes ajustar estos valores exportando las variables de entorno antes de iniciar la aplicación:

```bash
export PLC_HOST=192.168.0.10
export PLC_ANALOG_DB=5
export PLC_ANALOG_OFFSET=0
export PLC_ANALOG_TYPE=REAL
npm start
```

### Proyecto de ejemplo en TIA Portal

1. Crear un DB (ej. `DB1`) con las siguientes variables:
   - `AnalogValue` de tipo `REAL` en la dirección `DB1.DBD0`.
   - `StartCmd` (`Bool`) en `DB1.DBX4.0`.
   - `StopCmd` (`Bool`) en `DB1.DBX4.1`.
   - `EmergencyCmd` (`Bool`) en `DB1.DBX4.2`.
2. Habilitar el acceso PUT/GET en la CPU para que Snap7 pueda leer/escribir.
3. Ejecutar PLCSim Advance y asegurarse de que la CPU esté accesible desde la máquina que corre la app (comprobar IP y firewall).

### Funcionamiento

- El módulo `SiemensClient` intenta cargar `node-snap7`. Si no está disponible, la aplicación entra en modo simulación y genera valores analógicos aleatorios para pruebas.
- Se realiza una lectura periódica del valor analógico y se envía al renderer mediante IPC (`plc:analog-value`).
- Los botones del renderer envían comandos (`plc:set-command`) que escriben bits de marcha, paro y paro de emergencia, además del valor analógico.

## Desarrollo

- El `preload.js` expone métodos seguros (`window.plc`) para que el renderer invoque comandos y escuche actualizaciones sin habilitar `nodeIntegration`.
- Para extender la lógica del PLC, edita `src/siemens-client.ts` y transpílalo o adapta la versión JavaScript (`src/siemens-client.js`).

## Licencia

ISC

