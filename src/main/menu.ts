import { Menu, type MenuItemConstructorOptions } from 'electron'

/** Su Mac il menu serve sempre: senza, Cmd+C, Cmd+V e Cmd+Q non funzionano. */
export const macMenu: MenuItemConstructorOptions[] = [
  {
    label: 'Posta',
    submenu: [
      { role: 'about', label: 'Informazioni su Posta' },
      { type: 'separator' },
      { role: 'hide', label: 'Nascondi Posta' },
      { role: 'hideOthers', label: 'Nascondi altre' },
      { role: 'unhide', label: 'Mostra tutte' },
      { type: 'separator' },
      { role: 'quit', label: 'Esci da Posta' }
    ]
  },
  {
    label: 'Modifica',
    submenu: [
      { role: 'undo', label: 'Annulla' },
      { role: 'redo', label: 'Ripeti' },
      { type: 'separator' },
      { role: 'cut', label: 'Taglia' },
      { role: 'copy', label: 'Copia' },
      { role: 'paste', label: 'Incolla' },
      { role: 'selectAll', label: 'Seleziona tutto' }
    ]
  },
  {
    label: 'Finestra',
    submenu: [
      { role: 'minimize', label: 'Riduci a icona' },
      { role: 'togglefullscreen', label: 'Schermo intero' },
      { role: 'close', label: 'Chiudi' }
    ]
  }
]

export function setupMenu(packaged: boolean): void {
  if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate(macMenu))
  else if (packaged) Menu.setApplicationMenu(null)
}
