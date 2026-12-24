const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  // Native drag — sends the real paths of every dragged file to the OS drag system.
  // previewDataUrl carries the drag icon for formats Chromium cannot decode.
  startNativeDrag: (filePaths, previewDataUrl) => {
    ipcRenderer.send('start-native-drag', { filePaths, previewDataUrl })
  },

  // Open folder picker dialog
  selectFolder: () => ipcRenderer.invoke('select-folder'),

  // Show file in Finder/Explorer
  revealInExplorer: (filePath) => {
    ipcRenderer.send('reveal-in-explorer', filePath)
  },

  // Open with default app
  openFile: (filePath) => {
    ipcRenderer.send('open-file', filePath)
  },

  // Puts a picture on the system clipboard. filePath is tried first; dataUrl is the fallback.
  copyImage: (payload) => ipcRenderer.invoke('copy-image', payload),

  // Drops pictures kept from earlier viewing, for when their folder was made secret.
  clearHttpCache: () => ipcRenderer.invoke('clear-http-cache'),

  // Check if running inside Electron
  isElectron: true,

  // Empty when unset, so the page can fall back to its own default.
  apiOrigin: process.env.MEDIATAGGER_API_URL || process.env.VITE_API_ORIGIN || '',

  // Saves the address and reloads the window when it changes. Empty is this PC.
  setApiOrigin: (origin) => ipcRenderer.invoke('set-api-origin', origin)
})
