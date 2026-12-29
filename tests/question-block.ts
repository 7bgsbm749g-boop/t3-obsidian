import {questionToken,questionUrl,type PendingQuestion,type QuestionTarget} from '../src/interaction/questions';

/** The block that versions up to 0.1.2 wrote into a note for an open question. */
export function questionBlock(request:Pick<PendingQuestion,'questions'|'responseMode'>,target:QuestionTarget):string {
  const token=questionToken(target),body=request.questions.map(q=>`<p class="send-to-t3-question-prompt">${q.question}</p>${q.options.length?`<ul>${q.options.map(o=>`<li>${o.label}: ${o.description}</li>`).join('')}</ul>`:''}`).join('');
  return `<!-- t3-question:start:${token} -->\n<div class="send-to-t3-question" data-t3-question="${token}"><div class="send-to-t3-question-heading"><span data-t3-tool-icon="message-circle" aria-hidden="true"></span><strong>${request.responseMode==='message'?'Question pending':'Answer needed'}</strong><a href="${questionUrl(target)}">Answer</a></div>${body}</div>\n<!-- t3-question:end:${token} -->`;
}
