import { contextBridge, ipcRenderer } from 'electron'
import type { PostaApi } from '../renderer/src/types'

const api: PostaApi = {
  account: () => ipcRenderer.invoke('account'),
  connect: (email, password) => ipcRenderer.invoke('connect', email, password),
  disconnect: () => ipcRenderer.invoke('disconnect'),
  list: (folder) => ipcRenderer.invoke('list', folder),
  search: (query) => ipcRenderer.invoke('search', query),
  read: (id) => ipcRenderer.invoke('read', id),
  send: (mail) => ipcRenderer.invoke('send', mail),
  google: () => ipcRenderer.invoke('google'),
  openFile: (id, part, name) => ipcRenderer.invoke('openFile', id, part, name),
  saveFile: (id, part, name) => ipcRenderer.invoke('saveFile', id, part, name)
}

contextBridge.exposeInMainWorld('posta', api)
