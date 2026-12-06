import { DISPATCH_TABLES } from '../../lib/crmSchema.js';
import { makeCrmDomain } from './crm.js';

export const DOMAINS = Object.entries(DISPATCH_TABLES).map(([name, def]) => makeCrmDomain(name, def));
