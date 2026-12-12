#!/usr/bin/env node
import { nodeVersionWarning } from '@shakedown-dev/core';
import { createProgram } from './cli.js';

const warning = nodeVersionWarning();
if (warning) console.error(warning);

const code = await createProgram().run(process.argv.slice(2));
process.exitCode = code;
