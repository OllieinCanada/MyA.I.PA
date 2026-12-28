'use strict';
// Offline cases. These labels are independent of the parser. Only the
// final equipment group supplies simulated model hints for job classification.
function cases() {
  const rows = [];
  const add = (expected, phrase, args={}) => rows.push({expected,phrase,args});
  const devices = ['pool pump','ceiling fan','attic fan','doorbell','outlet',
    'light fixture','circuit breaker','thermostat','garage door opener','EV charger'];
  const cross = (expected, patterns, items=devices) => {
    for (const pattern of patterns) {
      for (const item of items) add(expected,pattern.replace('@',item));
    }
  };
  cross('repair', [
    'My @ was installed last year and now it won’t start.',
    'Would you be able to repair the @?',
    'I think the @ is broken.',
    'My @ quit on me this morning.',
    'The @ is acting up again.',
    'It’s the @. It doesn’t work.',
    'The @ stopped working yesterday.',
    'Can someone fix our @ please?',
    'There’s no power to my @.',
    'My @ went dead.',
    'My @ isn’t working at all.',
    'I’d like the @ repaired before Friday.'
  ]);
  cross('install', [
    'Could you put in a new @ for us?',
    'Can somebody install my @?',
    'We need the @ installed downstairs.',
    'Could we add a second @ upstairs?',
    'It’s a new @ that I need connected.',
    'I bought a new @. Would you come wire it up?',
    'Could you fit a @ in the basement?',
    'I’m looking for @ installation.',
    'Can I get another @ added?',
    'We’re upgrading the @ in our house.'
  ]);
  cross('service', [
    'I just want the @ checked.',
    'Can you come inspect my @?',
    'Could somebody take a look at the @?',
    'I’m looking for maintenance on the @.',
    'We need to troubleshoot our @.',
    'Can you test the @ before we move in?'
  ]);
  cross('connection', [
    'I need my @ connected.',
    'Would you hook up the @?',
    'We need our @ wired up.',
    'Can you reconnect my @?',
    'My @ needs hooking up.',
    'Is someone able to get my @ hooked up?'
  ]);
  cross('clarify', [
    'How much would it cost to replace my @?',
    'I’m not sure if I need the @ repaired or replaced.',
    'Could I get a quote for a @ installation?',
    'I don’t need anything installed. It’s the @.'
  ]);
  for (const equipment of ['kiln','sauna','compressor','freezer','dryer','furnace','lift','inverter','oven','motor']) {
    for (const [phrase,jobKind] of [
      ['My @ gave up the ghost.','repair'],
      ['The @ has been temperamental lately.','repair'],
      ['I’d like a professional opinion on the @.','service'],
      ['We’re bringing a @ into the building for the first time.','install']
    ]) add('proposal',phrase.replace('@',equipment),{equipment,jobKind});
  }
  for (const line of [
    'I just told you.', 'I already said that.', 'Why are you asking again?', 'You just asked me.',
    'What do you mean?', 'I don’t understand.', 'You’re not listening.', 'I gave you that.',
    'I just did.', 'Say that again.', 'I told you already.', 'Like I said earlier.',
    'You already asked.', 'How many times do I have to say it?', 'As I said before.',
    'I answered that one.', 'I’m confused.', 'We already told you.', 'I just said it.', 'I already gave you that.'
  ]) add('help',line);
  cross('danger',['There are sparks coming from the @.','There’s a burning smell near my @.']);
  for (const line of [
    'I want to know the total.', 'How much are parts?', 'Can you do it for less?', 'I disagree.', 'I have not approved that.',
    'Is that per hour?', 'Is tax included?', 'Wait a minute.', 'I need to check first.', 'That sounds expensive.',
    'My landlord decides.', 'Not at that price.', 'I can’t afford that.', 'Can we talk tomorrow?', 'Only for half that.',
    'Did you say fifty?', 'Is there a travel charge?', 'That is too much.', 'Let me think.', 'I’m not agreeing to anything.'
  ]) add('priceHold',line);
  for (const line of [
    'No texts please.', 'No, don’t send anything.', 'Please don’t message me.', 'I never agreed to texts.',
    'Yes, but only one.', 'Text a different number.', 'I withdraw permission.', 'Not this number.',
    'Please call instead.', 'Never text me.', 'Can you email me instead?', 'Stop sending texts.',
    'Do not contact me.', 'No thank you.', 'I meant yes to the price.', 'Is there a charge for that?',
    'Who gets the second text?', 'I would rather not.', 'I only wanted a phone call.', 'Yes, but not right now.'
  ]) add('smsHold',line);
  return rows;
}
module.exports = {cases};
