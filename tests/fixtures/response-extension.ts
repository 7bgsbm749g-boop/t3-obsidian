import {EditorState,type Extension} from '@codemirror/state';
import type {NativeResponseView} from '../../src/responses/native-response-view';
import {responseMoveHistory} from '../../src/responses/response-move';

/** The filter and history that the plugin registers once for every pane. */
export const responseExtension=(adapter:NativeResponseView):Extension=>[EditorState.transactionFilter.of(transaction=>adapter.filterTransaction(transaction)),responseMoveHistory()];
