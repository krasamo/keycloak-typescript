import { userManagerTestSuite } from './managers/user-manager.suite';
import { tokenManagerTestSuite } from './managers/token-manager.suite';

export const unitTests = () => {
  describe('Unit tests', () => {
    describe('User Manager Unit Tests', () => {
      userManagerTestSuite();
    });

    describe('Token Manager Unit Tests', () => {
      tokenManagerTestSuite();
    });
  });
};
