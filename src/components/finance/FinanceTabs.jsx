import React from 'react';
import PillTabs from '@/components/layout/PillTabs';
import { FINANCE_TABS } from '@/lib/finance';

export const FINANCE_PANEL_ID = "finance-panel";
export const financeTabId = (id) => `finance-tab-${id}`;

export default function FinanceTabs({ tab, onChange }) {
  return <PillTabs sticky label="Áreas de Finanças" items={FINANCE_TABS} value={tab} onChange={onChange}
    panelId={FINANCE_PANEL_ID} tabId={financeTabId} />;
}
