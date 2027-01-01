#!/usr/bin/env node
// Embed assets/icon.ico into a stock Electron exe -> Catcap.exe.
// Usage: npm i resedit (anywhere) then
//   RESEDIT_PATH=/path/to/node_modules/resedit node scripts/embed-icon.js \
//     electron.exe assets/icon.ico ../.Catcap-icon.exe
'use strict';
const fs = require('fs');
const { NtExecutable, NtExecutableResource, Resource, Data } =
  require(process.env.RESEDIT_PATH || 'resedit');
const exe = NtExecutable.from(fs.readFileSync(process.argv[2]));
const res = NtExecutableResource.from(exe);
const ico = Data.IconFile.from(fs.readFileSync(process.argv[3]));
Resource.IconGroupEntry.replaceIconsForResource(
  res.entries, 1, 1033, ico.icons.map((i) => i.data));
res.outputResource(exe);
fs.writeFileSync(process.argv[4], Buffer.from(exe.generate()));
console.log('icon embedded ->', process.argv[4]);
