import React, { useMemo } from 'react';
import PillTabs from '@/components/layout/PillTabs';
import { BUSINESS_TABS } from '@/lib/business';

export const BUSINESS_PANEL_ID = 'negocios-painel';
export const businessTabId = (id) => `negocios-aba-${id}`;

export default function BusinessTabs({ tab, onChange, badges }) {
  const items = useMemo(
    () =>
      BUSINESS_TABS.map((item) => {
        const badge = badges?.[item.id];
        const hasBadge = badge !== undefined && badge !== null && badge !== '';
        return {
          ...item,
          badge: hasBadge ? badge : undefined,
          // Com contagem, o leitor de tela ouve o número junto do nome da aba.
          buttonProps: {
            'aria-label': hasBadge ? `${item.label}, ${badge}` : item.label,
          },
        };
      }),
    [badges],
  );

  return (
    <PillTabs
      sticky
      label="Áreas de Negócios"
      items={items}
      value={tab}
      onChange={onChange}
      panelId={BUSINESS_PANEL_ID}
      tabId={businessTabId}
    />
  );
}
