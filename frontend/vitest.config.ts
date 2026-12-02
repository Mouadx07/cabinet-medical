// Extra Vitest options for `ng test` (angular.json → test.options.runnerConfig).
// Half the cores: jsdom suites time out when every core runs one while other checks run too.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    maxWorkers: '50%',
  },
});
