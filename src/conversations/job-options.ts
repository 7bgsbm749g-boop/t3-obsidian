import type {OutgoingContext} from '../connection/send-contracts';
import type {ModelSelection,WorkspaceMode} from './model-defaults';
import type {IntermediateMode,FinalAnswerFormat} from '../responses/response-presentation';

/** A dialog-local draft. Missing values inherit; false is an explicit Off. */
export interface JobOverrides {interactionMode?:'default'|'plan';workspace?:WorkspaceMode;providerCommand?:string;inlineNote?:boolean;inlineUserPrompt?:string;context?:OutgoingContext;modelSelection?:ModelSelection;inline?:{enabled?:boolean}}
export interface InlineDefaults {enabled:boolean;finalAnswerFormat?:FinalAnswerFormat}
export interface ResolvedJobOptions {interactionMode?:'default'|'plan';/** Only for a new thread. */workspace?:WorkspaceMode;providerCommand?:string;inlineNote?:boolean;inlineUserPrompt?:string;context?:OutgoingContext;modelSelection?:ModelSelection;version:1;inline:{enabled:boolean;intermediateMode:IntermediateMode;finalAnswerFormat:FinalAnswerFormat}}
export function resolveJobOptions(defaults:InlineDefaults,draft:JobOverrides={}):ResolvedJobOptions {
  return {version:1,...(draft.interactionMode?{interactionMode:draft.interactionMode}:{}),...(draft.workspace?{workspace:draft.workspace}:{}),...(draft.providerCommand?{providerCommand:draft.providerCommand}:{}),...(draft.inlineNote?{inlineNote:true,...(draft.inlineUserPrompt?.trim()?{inlineUserPrompt:draft.inlineUserPrompt}:{})}:{}),...(draft.context?{context:structuredClone(draft.context)}:{}),...(draft.modelSelection?{modelSelection:structuredClone(draft.modelSelection)}:{}),inline:{enabled:draft.inline?.enabled??defaults.enabled,intermediateMode:'collapse',finalAnswerFormat:'raw-markdown'}};
}
