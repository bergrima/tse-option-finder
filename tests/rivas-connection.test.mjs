import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';
const { extensionVersionSupported } = await import(moduleUrl('../lib/rivas-extension.ts'));
for (const version of [undefined, '', 'unknown', '1.1.9', '1.2.0', '1.2.1', '1.2.2', '2.0.0', '1.2.3-beta']) assert.equal(extensionVersionSupported(version), false);
for (const version of ['1.2.3', '1.2.4', '1.3.0']) assert.equal(extensionVersionSupported(version), true);
