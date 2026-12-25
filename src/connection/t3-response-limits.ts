export interface StreamReadFailure {kind:'response-too-large';operation:'snapshot'|'final-reply';key?:string}
export const RESPONSE_SIZE_FAILURE='Reply not saved: T3 rejected the response size.';
/** A display-only warning. Retain all received text and the original body. */
export function failedStreamBody(body:string):string {
  const warning=`> [!failure] **${RESPONSE_SIZE_FAILURE}**\n> The oversized download has stopped.\n\n`;
  return body.startsWith(warning)?body:warning+body;
}
