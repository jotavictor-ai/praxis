import React, { useMemo } from 'react';
import PillTabs from '@/components/layout/PillTabs';
import { visibleBusinessTabs } from '@/lib/business';

export const BUSINESS_PANEL_ID = 'negocios-painel';
export const businessTabId = (id) => `negocios-aba-${id}`;

export default function BusinessTabs({ tab, onChange, badges, isLegacyOwner = true, tabs: customTabs = null }) {
  const sourceTabs = customTabs || visibleBusinessTabs({ isLegacyOwner });
  const items = useMemo(
    () =>
      sourceTabs.map((item) => {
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
    [sourceTabs, badges],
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
