import { defineConfig } from 'checkly';
import { EmailAlertChannel, Engine, Frequency } from 'checkly/constructs';

/**
 * Synthetic monitoring for Onana: one Playwright Check Suite running the opening smoke
 * spec against the deployed game. The suite is selected by the `checkly` Playwright
 * project, so a new spec is added to monitoring by matching that project's `testMatch`,
 * not by editing this file.
 *
 * The game needs its world built in the browser, which is why there is one suite and one
 * check rather than the whole e2e suite: under software WebGL a load takes minutes.
 */

const emailAlert = new EmailAlertChannel('default-email-alert', {
  address: 'leonljunghorn@gmail.com',
  sendFailure: true,
  sendRecovery: true,
  sendDegraded: false,
});

export default defineConfig({
  projectName: 'terminal-velocity',
  logicalId: 'terminal-velocity',
  repoUrl: 'https://github.com/12ants/hello',
  checks: {
    playwrightConfigPath: './playwright.config.ts',
    // Every check defined below inherits this channel.
    alertChannels: [emailAlert],
    playwrightChecks: [
      {
        name: 'Terminal Velocity opening smoke',
        logicalId: 'terminal-velocity-opening-smoke',
        description: 'Loads the default world, opens the map and world settings, and switches to freecam.',
        pwProjects: ['checkly'],
        // The package engines allow 20.19 too, which is EOL and remapped with a warning.
        engine: Engine.node('22'),
        frequency: Frequency.EVERY_30M,
        locations: ['eu-west-1'],
        // Checkly runs the deployed game, so the bundle only needs the test suite and the
        // dependency manifests; no web server or world cache is bundled.
        include: ['package.json', 'package-lock.json'],
      },
    ],
  },
  cli: {
    // Local `checkly test` runs against the same region the monitor uses.
    runLocation: 'eu-west-1',
    retries: 0,
  },
});
