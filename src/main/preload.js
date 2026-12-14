'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = (ch) => (cb) => ipcRenderer.on(ch, (_e, v) => cb(v));
const call = (ch) => (arg) => ipcRenderer.invoke(ch, arg);

contextBridge.exposeInMainWorld('netstrings', {
  onUpdate: on('ns:update'),
  onStatus: on('ns:status'),
  onIcons: on('ns:icons'),
  onMenu: on('ns:menu'),
  setMode: call('ns:setMode'),
  restore: call('ns:restore'),
  locate: call('ns:locate'),
  quit: call('ns:quit'),
  closeTabs: call('ns:closeTabs'),
  openExtensions: call('ns:openExtensions'),
});
