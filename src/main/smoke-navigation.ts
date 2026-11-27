// Runs only inside the isolated Electron smoke renderer.
export const smokeNavigation = `
  async function tool(label) {
    const sidebar = (name) => document.querySelector('#studio-nav button[aria-label="' + name + '"]');
    const quick = sidebar(label);
    if (quick) { quick.click(); return; }
    sidebar('Settings').click();
    for (let attempt = 0; attempt < 100; attempt++) {
      const entry = [...document.querySelectorAll('main button')].find((node) => node.textContent === label);
      if (entry && sidebar('Settings').getAttribute('aria-current') === 'page') {
        const details = entry.closest('details');
        if (details) details.open = true;
        entry.click();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(label + ' was not reachable from Studio tools');
  }
`;
