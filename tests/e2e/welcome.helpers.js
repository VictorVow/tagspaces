import { clearStorage } from './clearstorage.helpers';

export async function clearDataStorage(isWeb) {
  if (isWeb) {
    //await global.context.clearCookies();
    //await global.context.clearStorageState();
    await global.client.evaluate(() => {
      window.history.pushState('', document.title, window.location.pathname);
      localStorage.clear();
    });
    await global.client.reload();
  } else {
    // await closeWelcomePlaywright();
    await clearStorage();
  }

  // await closeWelcomePlaywright();
}

export async function closeWelcomePlaywright() {
  // Order matters since the onboarding redesign: the License dialog now
  // opens alone first, and the Onboarding wizard is chained from the
  // license-accept handler. Dismiss them in that order. Each step is best-
  // effort — if the user already accepted the license in a prior test in
  // the same worker, the wait will timeout harmlessly.
  //
  // The license dialog can mount a few seconds AFTER app-ready on slower
  // machines, so a single 3s probe can miss it and leave it covering the
  // whole window (every subsequent click times out "waiting for element to
  // be stable"). Retry the accept until the dialog is gone or 10s pass.
  let licenseFound = false;
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try {
      const license = await global.client.waitForSelector(
        '[data-tid=agreeLicenseDialog]',
        { timeout: 1000, state: 'visible' },
      );
      if (license) {
        await license.click();
        licenseFound = true;
        // confirm the dialog actually unmounted; loop again if it's still up
        await global.client
          .waitForSelector('[data-tid=agreeLicenseDialog]', {
            timeout: 2000,
            state: 'detached',
          })
          .catch(() => {});
      } else {
        break;
      }
    } catch (e) {
      break; // license dialog not present — nothing to accept
    }
  }
  // Onboarding only chains in if the license was just accepted. Skip the
  // wait otherwise to avoid penalising tests where neither dialog is up.
  if (licenseFound) {
    try {
      const onboarding = await global.client.waitForSelector(
        '[data-tid=closeOnboardingDialog]',
        { timeout: 3000, state: 'visible' },
      );
      if (onboarding) await onboarding.click();
    } catch (e) {
      // onboarding wizard not present (e.g., onboardingCompleted already)
    }
  } else {
    // No license dialog means this is a returning-user startup (e.g. after an
    // in-test reload on a worker that booted without extconfig.js). The
    // mobile-apps teaser auto-opens there on every start and its modal
    // swallows clicks, so dismiss it. Skipped on a fresh start on purpose —
    // the teaser must not show there, and TST9401 asserts that.
    try {
      const teaserClose = await global.client.waitForSelector(
        '[data-tid=closeMobileTeaserTID]',
        { timeout: 1000, state: 'visible' },
      );
      if (teaserClose) {
        await teaserClose.click();
        await global.client.waitForSelector('[data-tid=closeMobileTeaserTID]', {
          timeout: 5000,
          state: 'hidden',
        });
      }
    } catch (e) {
      // teaser not shown (hidden via settings or extconfig) — nothing to do
    }
  }
}
