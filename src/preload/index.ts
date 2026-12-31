import { contextBridge, ipcRenderer } from 'electron'
import type { PostaApi } from '../renderer/src/types'

function listen<T>(event: string, work: (value: T) => void): () => void {
  const listener = (_event: unknown, value: T) => work(value)
  ipcRenderer.on(event, listener)
  return () => ipcRenderer.removeListener(event, listener)
}

const api: PostaApi = {
  options: () => ipcRenderer.invoke('options'),
  setOptions: (options) => ipcRenderer.invoke('setOptions', options),
  setDark: (dark) => ipcRenderer.invoke('setDark', dark),
  readyVersion: () => ipcRenderer.invoke('readyVersion'),
  canHelp: () => ipcRenderer.invoke('canHelp'),
  remote: (start) => ipcRenderer.invoke('remote', start),
  openAnyDeskPage: () => ipcRenderer.invoke('openAnyDeskPage'),
  version: () => ipcRenderer.invoke('version'),
  openUpdatePage: () => ipcRenderer.invoke('openUpdatePage'),
  updateNow: () => ipcRenderer.invoke('updateNow'),
  writing: (on) => ipcRenderer.invoke('writing', on),
  onNews: (work) => listen('news', work),
  onOpen: (work) => listen('open', work),
  onUpdate: (work) => listen('update', work),
  onProgress: (work) => listen('progress', work),
  accounts: () => ipcRenderer.invoke('accounts'),
  connect: (kind, email, password, name) => ipcRenderer.invoke('connect', kind, email, password, name),
  setName: (name) => ipcRenderer.invoke('setName', name),
  disconnect: (email) => ipcRenderer.invoke('disconnect', email),
  refresh: () => ipcRenderer.invoke('refresh'),
  saved: (email, folder, view) => ipcRenderer.invoke('saved', email, folder, view),
  list: (email, folder, view) => ipcRenderer.invoke('list', email, folder, view),
  move: (moves) => ipcRenderer.invoke('move', moves),
  mark: (ids, folder, unread) => ipcRenderer.invoke('mark', ids, folder, unread),
  unread: (email) => ipcRenderer.invoke('unread', email),
  categories: (email) => ipcRenderer.invoke('categories', email),
  createCategory: (email, name) => ipcRenderer.invoke('createCategory', email, name),
  renameCategory: (email, id, name) => ipcRenderer.invoke('renameCategory', email, id, name),
  deleteCategory: (email, id) => ipcRenderer.invoke('deleteCategory', email, id),
  search: (email, query) => ipcRenderer.invoke('search', email, query),
  read: (id, unread) => ipcRenderer.invoke('read', id, unread),
  keepFile: (id, data) => ipcRenderer.invoke('keepFile', id, data),
  saveDraft: (draft) => ipcRenderer.invoke('saveDraft', draft),
  draftNow: (draft) => ipcRenderer.sendSync('draftNow', draft) as boolean,
  loadDraft: () => ipcRenderer.invoke('loadDraft'),
  send: (mail) => ipcRenderer.invoke('send', mail),
  scanners: () => ipcRenderer.invoke('scanners'),
  scan: (id) => ipcRenderer.invoke('scan', id),
  stopScan: () => ipcRenderer.invoke('stopScan'),
  contacts: () => ipcRenderer.invoke('contacts'),
  avatar: (address) => ipcRenderer.invoke('avatar', address),
  openLink: (href) => ipcRenderer.invoke('openLink', href),
  passwordPage: (kind) => ipcRenderer.invoke('passwordPage', kind),
  fileBytes: (id, part) => ipcRenderer.invoke('fileBytes', id, part),
  openFile: (id, part, name) => ipcRenderer.invoke('openFile', id, part, name),
  saveFile: (id, part, name) => ipcRenderer.invoke('saveFile', id, part, name)
}

contextBridge.exposeInMainWorld('posta', api)
