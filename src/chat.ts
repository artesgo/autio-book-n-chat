// One delta from a streamed chat reply; done marks the end of the stream.
export type ChatEvent = { delta?: string | null; done: boolean };
