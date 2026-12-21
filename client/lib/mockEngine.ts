import type { Item, Question, Risk, Source } from './types'

export const sampleRequest = 'Build a modern website quickly. Include product listings, but I do not want online payments. We may need an admin dashboard later. Launch by March.'
export const sampleReply = 'We definitely need an admin dashboard for managing products. The launch date is March 15, 2027.'
const risk = (s: 0 | 1 | 2, t: 0 | 1 | 2, c: 0 | 1 | 2, d: 0 | 1 | 2, reasons: Risk['reasons']): Risk => {
  const total = s + t + c + d
  return { s, t, c, d, total, band: total <= 2 ? 'Low' : total <= 5 ? 'Medium' : 'High', reasons }
}
export const initialSource: Source = { label: 'S1', kind: 'request', text: sampleRequest, createdAt: new Date().toISOString() }
export const replySource: Source = { label: 'S2', kind: 'reply', text: sampleReply, createdAt: new Date().toISOString() }
export const initialItems: Item[] = [
  { ref: 'R1', revision: 1, statement: 'Build a website', category: 'functional', status: 'Confirmed', sourceLabel: 'S1', quote: 'Build a modern website', start: 0, end: 22, evidenceType: 'quote', rationale: 'The request explicitly asks for a website.', flags: [], related: ['R2'], risk: null, reviewState: 'pending', createdBy: 'Extractor' },
  { ref: 'R2', revision: 1, statement: 'Modern visual style', category: 'design', status: 'Unclear', sourceLabel: 'S1', quote: 'modern', start: 8, end: 14, evidenceType: 'quote', rationale: '“Modern” is subjective and could mean different visual directions.', flags: ['weak_support'], related: ['R1'], risk: risk(1, 1, 1, 1, { s: 'A visual reference could prevent another design round.', t: 'No firm date is attached.', c: 'A redesign may add unplanned rounds.', d: 'No external dependency is named.' }), reviewState: 'pending', createdBy: 'Extractor' },
  { ref: 'R3', revision: 1, statement: 'Launch date', category: 'schedule', status: 'Unclear', sourceLabel: 'S1', quote: 'Launch by March', start: 131, end: 146, evidenceType: 'quote', rationale: 'The month is named, but no day or year is specified.', flags: ['vague_date'], related: ['R6'], risk: risk(1, 2, 1, 1, { s: 'The launch scope is stated generally.', t: 'A month without a day or year is hard to schedule.', c: 'Rush work may affect the estimate.', d: 'Client content timing is unknown.' }), reviewState: 'pending', createdBy: 'Extractor' },
  { ref: 'R4', revision: 1, statement: 'Product listings', category: 'functional', status: 'Confirmed', sourceLabel: 'S1', quote: 'Include product listings', start: 32, end: 56, evidenceType: 'quote', rationale: 'Product listings are explicitly requested.', flags: [], related: ['R5', 'R8'], risk: null, reviewState: 'pending', createdBy: 'Extractor' },
  { ref: 'R5', revision: 1, statement: 'Online payments', category: 'commercial', status: 'Excluded', sourceLabel: 'S1', quote: 'I do not want online payments', start: 62, end: 91, evidenceType: 'quote', rationale: 'The client explicitly excludes online payments.', flags: [], related: ['R4'], risk: null, reviewState: 'pending', createdBy: 'Extractor' },
  { ref: 'R6', revision: 1, statement: 'Admin dashboard', category: 'functional', status: 'Unclear', sourceLabel: 'S1', quote: 'We may need an admin dashboard later', start: 93, end: 129, evidenceType: 'quote', rationale: '“May” and “later” leave launch inclusion and functionality undecided.', flags: ['weak_support'], related: ['R3'], risk: risk(2, 1, 2, 2, { s: 'Dashboard scope and product management are unclear.', t: '“Later” has no committed milestone.', c: 'Adds screens, login and data management; changes the quote.', d: 'Product data structure may affect the storefront.' }), reviewState: 'pending', createdBy: 'Extractor' },
  { ref: 'R7', revision: 1, statement: 'Acceptance criteria', category: 'acceptance', status: 'Missing', sourceLabel: null, quote: null, start: null, end: null, evidenceType: 'absence', rationale: 'Nobody has defined what done means.', flags: [], related: ['R1'], risk: risk(2, 1, 1, 1, { s: 'No measurable definition of a finished website.', t: 'Sign-off timing is not defined.', c: 'Rework can grow without clear acceptance.', d: 'No dependencies identified.' }), reviewState: 'pending', createdBy: 'Gap Finder' },
  { ref: 'R8', revision: 1, statement: 'Who provides product text and photos', category: 'content', status: 'Missing', sourceLabel: null, quote: null, start: null, end: null, evidenceType: 'absence', rationale: 'Late content can stall the pages.', flags: [], related: ['R4'], risk: risk(1, 2, 1, 1, { s: 'Listing details depend on supplied content.', t: 'Late content can delay the launch.', c: 'Content production may not be included.', d: 'Client-provided assets are a dependency.' }), reviewState: 'pending', createdBy: 'Gap Finder' },
]
export const questions: Question[] = [
  { ref: 'R6', text: 'Should the admin dashboard be part of the first launch, and what should it manage: products, orders, customers?', rank: 1, total: 7, band: 'High' },
  { ref: 'R3', text: 'Which date in March should the site launch by?', rank: 2, total: 5, band: 'Medium' },
  { ref: 'R8', text: 'Who will provide the product text and photos, and by when?', rank: 3, total: 5, band: 'Medium' },
  { ref: 'R7', text: 'What should be working for you to consider the site finished?', rank: 4, total: 5, band: 'Medium' },
  { ref: 'R2', text: 'Can you share one or two websites whose look you like?', rank: 5, total: 4, band: 'Medium' },
]
export const wait = (ms = 380) => new Promise((resolve) => setTimeout(resolve, ms))
