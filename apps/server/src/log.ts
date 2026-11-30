type LogEvent =
  | { event: 'unhandled_error'; name: string }
  | { event: 'rate_limit_hit'; limiter: 'PREVIEW_LIMIT' | 'CAPTURE_LIMIT' | 'AUTH_LIMIT' }
  | {
      event: 'delivery_failed';
      captureId: string;
      deliveryId: string;
      notionStatus: number | null;
      errorCode: string;
      retryable: boolean;
    }
  | {
      event: 'delivery_retry';
      captureId: string;
      deliveryId: string;
      outcome: 'delivered' | 'failed';
      attempts: number;
    };

export function logEvent(fields: LogEvent) {
  if (fields.event === 'unhandled_error') console.error(fields);
  else console.log(fields);
}
