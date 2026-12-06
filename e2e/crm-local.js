import { test as base, expect } from '@playwright/test';

export { expect };
export const test = base.extend({
  context: async ({context,baseURL},use) => {
    if (process.env.PRAXIS_E2E_LOCAL_STACK === '1') {
      if (new URL(baseURL).hostname !== '127.0.0.1') throw new Error('O CRM requer a pilha local.');
      await context.route('**/*',route => {
        if (new URL(route.request().url()).origin === new URL(baseURL).origin) return route.continue();
        if (route.request().resourceType() === 'stylesheet') return route.fulfill({contentType:'text/css',body:''});
        return route.abort('blockedbyclient');
      });
    }
    await use(context);
  },
});
test.use({timezoneId:'America/Fortaleza',serviceWorkers:'block',launchOptions:{
  executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  args:['--no-sandbox','--disable-background-networking','--disable-component-update','--disable-sync',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
    '--proxy-server=http://127.0.0.1:19399','--proxy-bypass-list=127.0.0.1;localhost'],
}});
