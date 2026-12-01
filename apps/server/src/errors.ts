import type { ApiErrorBody, ApiErrorCode } from '@link-router/shared';
export class AppError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 409 | 429 | 502,
    public code: ApiErrorCode,
    message: string,
    public captureId?: string,
  ) {
    super(message);
  }
}
export const errorBody = (code: ApiErrorCode, message: string): ApiErrorBody => ({
  error: { code, message },
});
