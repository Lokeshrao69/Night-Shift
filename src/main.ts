import { setTimeout as delay } from 'node:timers/promises';
import { tick } from './service.ts';

do {
  console.log(await tick());
  if (process.env.PROOFSHIFT_WATCH !== '1') break;
  await delay(60000);
} while (true);
