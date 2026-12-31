import { payloadForDraft, applyIdentityMap, orderedReview } from './src/pages/admin/structured-builder-model.ts';

let input = '';
for await (const chunk of process.stdin) input += chunk;
const request = JSON.parse(input);
const draft = request.map ? applyIdentityMap(request.draft, request.map) : request.draft;
process.stdout.write(JSON.stringify({ draft, payload: payloadForDraft(draft), review: orderedReview(draft) }));
