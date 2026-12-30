import { contextBridge, ipcRenderer } from 'electron'
import type { PostaApi } from '../renderer/src/types'

const api: PostaApi = {
  account: () => ipcRenderer.invoke('account'),
  connect: (email, password, name) => ipcRenderer.invoke('connect', email, password, name),
  setName: (name) => ipcRenderer.invoke('setName', name),
  disconnect: () => ipcRenderer.invoke('disconnect'),
  saved: (folder, view) => ipcRenderer.invoke('saved', folder, view),
  list: (folder, view) => ipcRenderer.invoke('list', folder, view),
  move: (moves) => ipcRenderer.invoke('move', moves),
  mark: (ids, folder, flag, on) => ipcRenderer.invoke('mark', ids, folder, flag, on),
  unread: () => ipcRenderer.invoke('unread'),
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
  contacts: () => ipcRenderer.invoke('contacts'),
  avatar: (address) => ipcRenderer.invoke('avatar', address),
  google: () => ipcRenderer.invoke('google'),
  openFile: (id, part, name) => ipcRenderer.invoke('openFile', id, part, name),
  saveFile: (id, part, name) => ipcRenderer.invoke('saveFile', id, part, name)
}

contextBridge.exposeInMainWorld('posta', api)
