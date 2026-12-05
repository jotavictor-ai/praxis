import React from 'react';
import PillTabs from '@/components/layout/PillTabs';
import { BUSINESS_TABS } from '@/lib/business';

export const BUSINESS_PANEL_ID = 'negocios-painel';
export const businessTabId = (id) => `negocios-aba-${id}`;

export default function BusinessTabs({ tab, onChange }) {
  return <PillTabs sticky label="Áreas de Negócios" items={BUSINESS_TABS} value={tab} onChange={onChange}
    panelId={BUSINESS_PANEL_ID} tabId={businessTabId} />;
}
