// Jest
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest
} from '@jest/globals';

// Managers
import TokenManager from '../../../managers/TokenManager';

// Interfaces
import { IObserver } from '../../../observer/IObserver';

// Helpers
import * as RequestBuilder from '../../../helpers/request-builder';
import { AxiosHeaders } from 'axios';

const requestBuilderMock = jest.spyOn(RequestBuilder, 'requestBuilder');

const tokenUrl =
  'http://keycloak.test/realms/master/protocol/openid-connect/token';

const tokenResponse = (accessToken: string, expiresIn = 300) => ({
  data: {
    access_token: accessToken,
    refresh_token: `${accessToken}-refresh`,
    expires_in: expiresIn,
    refresh_expires_in: 0
  },
  status: 200,
  statusText: 'OK',
  headers: {},
  config: { headers: new AxiosHeaders() },
  request: {}
});

const sentGrant = (call: number) =>
  new URLSearchParams(
    (requestBuilderMock.mock.calls[call][0] as { body: string }).body
  );

export const tokenManagerTestSuite = () => {
  describe('Token Manager Unit Tests', () => {
    let observer: IObserver & { update: jest.Mock };
    let unhandledRejections: unknown[];
    let consoleError: ReturnType<typeof jest.spyOn>;
    let consoleWarn: ReturnType<typeof jest.spyOn>;
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };

    beforeEach(() => {
      jest.useFakeTimers();
      requestBuilderMock.mockReset();
      consoleError = jest
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      consoleWarn = jest
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);
      observer = { update: jest.fn() };
      unhandledRejections = [];
      process.on('unhandledRejection', onUnhandledRejection);
    });

    afterEach(() => {
      process.off('unhandledRejection', onUnhandledRejection);
      jest.clearAllTimers();
      jest.useRealTimers();
      consoleError.mockRestore();
      consoleWarn.mockRestore();
      requestBuilderMock.mockReset();
    });

    const initialize = async (requestOfflineAccess?: boolean) => {
      const manager = new TokenManager(tokenUrl, [observer]);

      await manager.initializeManager({
        clientId: 'admin-cli',
        username: 'admin',
        password: 'secret',
        requestOfflineAccess
      });

      return manager;
    };

    // Lets the dropped timer promise settle so Node can report it if rejected.
    const flushUnhandledRejections = () =>
      new Promise((resolve) =>
        jest
          .requireActual<typeof import('timers')>('timers')
          .setImmediate(resolve)
      );

    describe('initializeManager', () => {
      it('should request a password grant and notify observers', async () => {
        requestBuilderMock.mockResolvedValueOnce(tokenResponse('first'));

        await initialize();

        const grant = sentGrant(0);
        expect(grant.get('grant_type')).toBe('password');
        expect(grant.get('username')).toBe('admin');
        expect(grant.get('scope')).toBe('offline_access');
        expect(observer.update).toHaveBeenLastCalledWith(expect.anything(), [
          'first'
        ]);
      });

      it('should not request offline access when disabled', async () => {
        requestBuilderMock.mockResolvedValueOnce(tokenResponse('first'));

        await initialize(false);

        expect(sentGrant(0).has('scope')).toBe(false);
      });
    });

    describe('scheduled refresh', () => {
      it('should refresh with the refresh token before expiry', async () => {
        requestBuilderMock
          .mockResolvedValueOnce(tokenResponse('first'))
          .mockResolvedValueOnce(tokenResponse('second'));

        await initialize();
        // 300s lifetime minus the 60s margin
        await jest.advanceTimersByTimeAsync(239_000);
        expect(requestBuilderMock).toHaveBeenCalledTimes(1);

        await jest.advanceTimersByTimeAsync(1_000);

        expect(requestBuilderMock).toHaveBeenCalledTimes(2);
        expect(sentGrant(1).get('grant_type')).toBe('refresh_token');
        expect(sentGrant(1).get('refresh_token')).toBe('first-refresh');
        expect(observer.update).toHaveBeenLastCalledWith(expect.anything(), [
          'second'
        ]);
      });

      it('should re-authenticate with the password grant when the refresh token is rejected', async () => {
        requestBuilderMock
          .mockResolvedValueOnce(tokenResponse('first'))
          .mockRejectedValueOnce(new Error('400 invalid_grant'))
          .mockResolvedValueOnce(tokenResponse('second'));

        await initialize();
        await jest.advanceTimersByTimeAsync(240_000);

        expect(sentGrant(2).get('grant_type')).toBe('password');
        expect(observer.update).toHaveBeenLastCalledWith(expect.anything(), [
          'second'
        ]);
      });

      it('should not crash the process when refresh and re-authentication both fail', async () => {
        requestBuilderMock
          .mockResolvedValueOnce(tokenResponse('first'))
          .mockRejectedValueOnce(new Error('503 refresh'))
          .mockRejectedValueOnce(new Error('503 re-authentication'));

        await initialize();
        await jest.advanceTimersByTimeAsync(240_000);
        await flushUnhandledRejections();

        expect(requestBuilderMock).toHaveBeenCalledTimes(3);
        expect(unhandledRejections).toEqual([]);
        expect(consoleError).toHaveBeenCalledWith(
          'Scheduled token refresh failed:',
          expect.any(Error)
        );
      });

      it('should recover on the next tick after a failed refresh cycle', async () => {
        requestBuilderMock
          .mockResolvedValueOnce(tokenResponse('first'))
          .mockRejectedValueOnce(new Error('503 refresh'))
          .mockRejectedValueOnce(new Error('503 re-authentication'))
          .mockResolvedValueOnce(tokenResponse('second'));

        await initialize();
        await jest.advanceTimersByTimeAsync(480_000);
        await flushUnhandledRejections();

        expect(requestBuilderMock).toHaveBeenCalledTimes(4);
        expect(sentGrant(3).get('grant_type')).toBe('refresh_token');
        expect(observer.update).toHaveBeenLastCalledWith(expect.anything(), [
          'second'
        ]);
        expect(unhandledRejections).toEqual([]);
      });

      it('should not crash the process when a short-lived token refresh fails', async () => {
        requestBuilderMock
          .mockResolvedValueOnce(tokenResponse('first', 5))
          .mockRejectedValueOnce(new Error('503 refresh'))
          .mockRejectedValueOnce(new Error('503 re-authentication'));

        await initialize();
        await jest.advanceTimersByTimeAsync(1_000);
        await flushUnhandledRejections();

        expect(requestBuilderMock).toHaveBeenCalledTimes(3);
        expect(unhandledRejections).toEqual([]);
      });
    });
  });
};
