export type ErrorCode =
  | 'invalid_order'
  | 'instrument_unavailable'
  | 'insufficient_buying_power'
  | 'insufficient_position'
  | 'not_allowed'
  | 'limit_violation'
  | 'not_found'
  | 'game_finished'
  | 'data_unavailable'
  | 'invalid_state';

export class SimulationError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'SimulationError';
  }
}
