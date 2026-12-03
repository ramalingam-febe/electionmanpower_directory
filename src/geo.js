import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const geo = JSON.parse(readFileSync(join(here, '..', 'data', 'geo.json'), 'utf8'));

export const districts = geo.districts; // [{no,name}]
export const acs = geo.acs; // [{no,name,districtNo}]

export const districtSet = new Set(districts.map((d) => d.no));
export const acToDistrict = new Map(acs.map((a) => [a.no, a.districtNo]));
