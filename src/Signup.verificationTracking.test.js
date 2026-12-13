import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HumanVerificationCheck } from './Signup';
import { createVerificationObservation, recordVerificationEvent, verificationReport, validVerificationObservation } from './signupVerificationObservation';
jest.mock('@vapi-ai/web', () => jest.fn());
let root, container, google, cloudflare, observation, onEvent, onVerify;
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true; jest.useFakeTimers();
  container=document.createElement('div'); document.body.append(container); root=createRoot(container);
  observation=createVerificationObservation('turnstile+recaptcha');
  onEvent=jest.fn(e => { observation=recordVerificationEvent(observation,e); }); onVerify=jest.fn();
  window.grecaptcha={render:jest.fn((_el,options)=>{google=options;return 0;}),reset:jest.fn()};
  window.turnstile={render:jest.fn((_el,options)=>{cloudflare=options;return 'fixture';}),remove:jest.fn()};
});
afterEach(() => { act(()=>root.unmount()); container.remove(); delete window.grecaptcha; delete window.turnstile;
  document.querySelectorAll('script[data-myaipa-recaptcha],script[data-myaipa-turnstile]').forEach(el=>el.remove());
  expect(jest.getTimerCount()).toBe(0); jest.useRealTimers(); });
const render = () => act(()=>root.render(<HumanVerificationCheck provider="turnstile+recaptcha" siteKey="synthetic-cloudflare" googleSiteKey="synthetic-google" onVerify={onVerify} onEvent={onEvent}/>));
const row = provider => verificationReport(observation).providers.find(p=>p.provider===provider);
test('one unfinished check is identified; completing both supplies independent proofs',()=>{
  render(); act(()=>google.callback('PRIVATE_GOOGLE_PROOF'));
  expect(row('recaptcha').state).toBe('completed'); expect(row('turnstile').state).toBe('ready');
  expect(row('turnstile').explanation).toContain('completion has not been observed');
  act(()=>cloudflare.callback('PRIVATE_CLOUDFLARE_PROOF'));
  expect(row('turnstile').state).toBe('completed');
  expect(onVerify).toHaveBeenLastCalledWith({recaptchaToken:'PRIVATE_GOOGLE_PROOF',turnstileToken:'PRIVATE_CLOUDFLARE_PROOF'});
  expect(JSON.stringify(observation)).not.toContain('PRIVATE_'); expect(validVerificationObservation(observation)).toBe(true);
});
test.each(['recaptcha','turnstile'])('%s expiry clears just that proof and retains the expiry event', provider=>{
  render(); act(()=>{google.callback('g');cloudflare.callback('c');});
  act(()=>(provider==='recaptcha'?google:cloudflare)['expired-callback']());
  expect(row(provider).state).toBe('expired');expect(row(provider).explanation).toContain('expired');
  expect(row(provider==='recaptcha'?'turnstile':'recaptcha').state).toBe('completed');
  expect(onVerify).toHaveBeenLastCalledWith(provider==='recaptcha'?{recaptchaToken:'',turnstileToken:'c'}:{recaptchaToken:'g',turnstileToken:''});
});
test.each(['recaptcha','turnstile'])('%s provider errors are distinct and callback payloads cannot leak', provider=>{
  render(); act(()=>(provider==='recaptcha'?google:cloudflare)['error-callback']('PRIVATE_ERROR'));
  expect(row(provider).state).toBe('error');expect(row(provider).events.at(-1).reason).toBe('provider_error');
  expect(JSON.stringify(observation)).not.toContain('PRIVATE_ERROR');
  if(provider==='turnstile'){act(()=>cloudflare['error-callback']('110200'));expect(row(provider).events.at(-1).code).toBe('110200');}
});
test('script failures identify Google and Cloudflare separately',()=>{
  delete window.grecaptcha;delete window.turnstile;render();
  act(()=>document.querySelector('script[data-myaipa-recaptcha]').dispatchEvent(new Event('error')));
  expect(row('recaptcha').events.at(-1).reason).toBe('script_load_error');expect(row('turnstile').state).toBe('loading');
  act(()=>document.querySelector('script[data-myaipa-turnstile]').dispatchEvent(new Event('error')));
  expect(row('turnstile').events.at(-1).reason).toBe('script_load_error');
});
test('missing widget readiness times out and a late successful load can recover',()=>{
  delete window.grecaptcha;delete window.turnstile;render();act(()=>jest.advanceTimersByTime(20000));
  for(const provider of ['recaptcha','turnstile'])expect(row(provider).events.at(-1).reason).toBe('load_timeout');
  window.grecaptcha={render:(_el,options)=>{google=options;options.callback('recovered');return 0;},reset:jest.fn()};
  act(()=>document.querySelector('script[data-myaipa-recaptcha]').dispatchEvent(new Event('load')));
  expect(row('recaptcha').state).toBe('completed');expect(row('recaptcha').events.some(e=>e.reason==='load_timeout')).toBe(true);
});
test('render exceptions cannot crash signup or expose exception text',()=>{
  window.turnstile.render=()=>{throw Error('PRIVATE_EXCEPTION');};render();
  expect(row('turnstile').events.at(-1).reason).toBe('widget_render_error');expect(JSON.stringify(observation)).not.toContain('PRIVATE_EXCEPTION');
});
