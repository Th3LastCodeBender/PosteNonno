import { contextBridge, ipcRenderer } from 'electron'
import type { PostaApi } from '../renderer/src/types'

const api: PostaApi = {
  account: () => ipcRenderer.invoke('account'),
  connect: (email, password, name) => ipcRenderer.invoke('connect', email, password, name),
  setName: (name) => ipcRenderer.invoke('setName', name),
  disconnect: () => ipcRenderer.invoke('disconnect'),
  saved: (folder, category) => ipcRenderer.invoke('saved', folder, category),
  list: (folder, category) => ipcRenderer.invoke('list', folder, category),
  move: (id, from, to) => ipcRenderer.invoke('move', id, from, to),
  categories: () => ipcRenderer.invoke('categories'),
  createCategory: (name) => ipcRenderer.invoke('createCategory', name),
  renameCategory: (id, name) => ipcRenderer.invoke('renameCategory', id, name),
  deleteCategory: (id) => ipcRenderer.invoke('deleteCategory', id),
  search: (query) => ipcRenderer.invoke('search', query),
  read: (id) => ipcRenderer.invoke('read', id),
  send: (mail) => ipcRenderer.invoke('send', mail),
  scanners: () => ipcRenderer.invoke('scanners'),
  scan: (id) => ipcRenderer.invoke('scan', id),
  stopScan: () => ipcRenderer.invoke('stopScan'),
  google: () => ipcRenderer.invoke('google'),
  openFile: (id, part, name) => ipcRenderer.invoke('openFile', id, part, name),
  saveFile: (id, part, name) => ipcRenderer.invoke('saveFile', id, part, name)
}

contextBridge.exposeInMainWorld('posta', api)
