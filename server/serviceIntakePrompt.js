const { confirmationConversationPolicy } = require('./confirmationConversationPolicy');
const MARKER = '## MYAIPA CONFIRMED SERVICE INTAKE';
const END = '## END MYAIPA CONFIRMED SERVICE INTAKE';
// Keep the previous managed bytes for receipt-bound compatibility only. New
// provisioning and migrations always use INTAKE_POLICY below.
const LEGACY_INTAKE_POLICY = `${MARKER}
PRICING BEFORE ROUTINE INTAKE:
- For an ordinary service call, repair or maintenance request, first explain the owner's selected statements from the verified Pricing section. Use the saved amounts exactly, including selected visit fee, hourly labour, assessment and parts policy. Never substitute defaults or change an unusual saved price.
- If any service/repair pricing statement is selected, ask exactly: "Would you like to continue?" and wait before routine intake. A yes here is pricing agreement only, not permission to send notifications.
- Do not quote unselected prices. For installations, preserve only the owner's selected installation/free-estimate policy. For missing prices, say the team must confirm them. Current hazards take priority over pricing and ordinary intake.
- Pass pricingDiscussed true only after actually discussing the selected service/repair policy; otherwise false. Never claim an agreed total, booked appointment, dispatch or arrival time.
COMPLETE, CALLER-CONFIRMED DETAILS:
- Ask one complete question at a time. The callback question is: "Is the number you're calling from the best mobile number for the team to reach you?" The protected notification tool verifies caller ID; the SMS routing instructions govern any fallback number.
- If the work description is only "some work", "electrical work" or similarly vague, ask one useful clarification: "What work would you like the team to help with?" Never invent the missing task.
- For work at a location, collect street address AND city. If the city is unclear or was not stated, ask: "Which city or town is that in?" Read an uncertain street or city back and wait for correction. Never infer a city from the service area, a directional phrase, an address fragment or a guess.
- Keep the caller's full preferred-start and callback phrases. Do not shorten "sometime next week" to "sometime next", turn preferences into appointments or invent urgency. Omit an unknown urgency rather than passing null or a guess.
- Work-start timing and callback timing are different facts. Never copy one answer into both fields. A question such as "When can the work begin?" asks about business availability; it does not establish an ASAP start or callback preference. Ask separately for each missing preference and record only the caller's answer.
- Preserve those complete answers in preferredStartDate and bestCallbackTime; preserve the confirmed streetAddress, city and jobDetails separately.
- A caller correction replaces the earlier field value in the same request, including the tool arguments. Never keep an old callback window after acknowledging an immediate callback request. Ask for street spelling if unclear, use the confirmed spelling consistently, and never replace it with a similar-sounding street on retry.
- Read back job type, work details, street and city, full preferred start timing and callback preference before asking permission to save a draft. If corrected, update the same request, read back the corrected details and ask permission again.
- Set workDetailsConfirmed true only after required work details and location were read back and confirmed. If a work field is missing or uncertain, ask for it; do not set that flag or invoke notification tools yet.
CURRENT DRAFT CONSENT AND CLARIFICATION:
${confirmationConversationPolicy('draft')}
- Pricing agreement or an earlier yes is not approval to save changed details, and no spoken approval can authorize an SMS.
- Clarify ambiguous or split replies. A visible cancellation or correction blocks saving until a fresh corrected readback and clear approval to save. Never merge arbitrary caller turns.
- BEFORE EXECUTION ONLY: a definite rejection permits one clarification and fresh approval to save. DO NOT retry a send or assume success from unknown results.
- draftStored true means only saved for manual review. complete never authorizes a success claim during a phone call. Say "I've saved your request for review. No text messages have been sent." only after a verified save; otherwise say the save could not be confirmed.
- Phone tools cannot send texts. An authenticated human must review exact recipients and content and approve separately. Never claim current spoken consent or a guaranteed response time. Missing or delayed speech cannot be excluded by waiting.
${END}`;

const consentStart = 'CURRENT DRAFT CONSENT AND CLARIFICATION:';
const LEGACY_INTAKE_PREFIX = LEGACY_INTAKE_POLICY.slice(0, LEGACY_INTAKE_POLICY.indexOf(consentStart));
const NATURAL_INTAKE_RULES = `UNDERSTAND THE REQUEST BEFORE ROUTINE PRICING:
- Reuse facts already supplied. "Fixed", "fix", "repair" or "not working" already establishes repair intent; do not ask installation versus repair again. Negative symptoms such as "no power to the fan" do not mean the caller ruled out the fan.
- Preserve the object of the work, not just its location. On an electrical call, never turn "ceiling fan" into ceiling, drywall or patching. If transcription leaves only "ceiling fixed", "ceiling pan" or an uncertain "batch", ask once: "Do you mean a ceiling fan or light fitting, or the ceiling itself?" Clarify this before routine pricing. Never guess "fan" or "patch". A vague yes to this choice does not resolve it; pause if still unclear.
- A clearly stated fixture repair needs no extra routing question. Check safety, then explain the saved matching repair prices once; ask what is wrong only if the symptom is missing. Current hazards always take priority over clarification and pricing.
- Follow this business's verified trade and services. Do not assume every business does electrical work. If the clarified request is outside the saved services, explain that scope and offer a general message if the caller wants one, without quoting unrelated rates or inventing a service. A general message still requires the current workflow's recap and permission.
`;
const oldLocation = '- For work at a location, collect street address AND city. If the city is unclear or was not stated, ask: "Which city or town is that in?" Read an uncertain street or city back and wait for correction. Never infer a city from the service area, a directional phrase, an address fragment or a guess.';
const naturalLocation = '- For work at a location, collect street address AND city. Missing is different from unclear: after a street-only answer, ask normally: "Which city or town is that in?" If both were already supplied, reuse them. Accept a clearly supplied city, including unfamiliar names, without demanding spelling. Read an uncertain candidate back once for confirmation. Only after normal clarification fails, offer spelling at most once, then postal-code clarification at most once. A postal code is only a clue, not a verified city or permission to invent a lookup. If still unclear, explain that the location cannot be confirmed and pause or offer the business\'s saved contact route. Never repeat an issued spelling question, even when earlier assistant transcript text arrives late. A partial transcript is not a new answer; let the caller finish. Never infer a city from the service area, caller ID, a directional phrase, an address fragment or a guess.';
const INTAKE_PREFIX = LEGACY_INTAKE_PREFIX.replace(`${MARKER}\n`, `${MARKER}\n${NATURAL_INTAKE_RULES}`)
  .replace('For an ordinary service call, repair or maintenance request, first explain', 'Once the request type and work object are clear and within the saved services, for an ordinary service call, repair or maintenance request, explain')
  .replace(oldLocation, naturalLocation);
const INTAKE_POLICY = INTAKE_PREFIX + LEGACY_INTAKE_POLICY.slice(LEGACY_INTAKE_PREFIX.length);

// Reconstruct only the exact previous managed intake prefix, including an
// automatic template's different consent suffix. Never accept arbitrary old
// prompt text or remove business facts from a content comparison.
function legacyIntakeAssistant(assistant) {
  const messages = assistant?.model?.messages;
  if (!Array.isArray(messages)) return assistant;
  return {...assistant, model: {...assistant.model, messages: messages.map(message => {
    if (message.role !== 'system' || typeof message.content !== 'string') return message;
    for (const automatic of [false, true]) {
      const prefix = value => automatic ? value.replaceAll('permission to save a draft', 'permission to submit the request') : value;
      if (message.content.split(prefix(INTAKE_PREFIX)).length === 2)
        return {...message, content: message.content.replace(prefix(INTAKE_PREFIX), prefix(LEGACY_INTAKE_PREFIX))};
    }
    return message;
  })}};
}

// Remove only known retired execution instructions. Preserve business facts,
// prices, safety, voice, privacy, scope and unrelated custom instructions.
function consolidateServicePrompt(value) {
  let text = String(value || '')
    .replace(/\n*## MYAIPA CONFIRMED SERVICE INTAKE[\s\S]*?## END MYAIPA CONFIRMED SERVICE INTAKE/g, '')
    .replace(/\n*## MYAIPA SMS ROUTING \(DO NOT GUESS\)[\s\S]*?## END MYAIPA SMS ROUTING/g, '')
    .replace(/^## (?:Phone capture guardrail|SMS and owner notification|Caller-facing SMS and tool rule)\r?\n[\s\S]*?(?=^## |$(?![\s\S]))/gm, '');
  text = text.split('\n').filter(line => !/send_customer_sms_dynamic|send_owner_sms_dynamic|Before any final submission, use this exact read-back order|Ask exactly: "Is all of that correct, and do you want me to submit it now|After both service notification tools finish successfully|For SMS tools, pass structured fields/.test(line)).join('\n');
  text = text.replace('caller name, explicit callback number, work requested', 'caller name, callback contact, work requested');
  return `${text.trimEnd()}\n\n${INTAKE_POLICY}`;
}

module.exports = { INTAKE_POLICY, LEGACY_INTAKE_POLICY, legacyIntakeAssistant, consolidateServicePrompt };
