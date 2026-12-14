#!/usr/bin/env python3
"""GET-only audit scan. Never emit credentials, raw events or phone values."""
import base64
import calendar
import datetime as dt
import hashlib
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def main():
    with open(os.environ['GITHUB_EVENT_PATH']) as f:
        inputs = json.load(f).get('inputs', {})
    target = inputs.get('number', '')
    if not re.fullmatch(r'\+1[2-9]\d{9}', target):
        raise ValueError('A North American E.164 number is required.')
    key = os.environ.get('TWILIO_AUDIT_API_KEY', '')
    secret = os.environ.get('TWILIO_AUDIT_API_SECRET', '')
    if not re.fullmatch(r'SK[a-fA-F0-9]{32}', key) or not secret:
        print(json.dumps({'status': 'credentials_missing_or_key_sid_invalid'}))
        return 1
    auth = 'Basic ' + base64.b64encode((key + ':' + secret).encode()).decode()
    end = dt.datetime.now(dt.timezone.utc)
    start = end - dt.timedelta(days=30)
    extended = inputs.get('extended_history') == 'true'
    if extended:
        year, month_index = divmod(end.year * 12 + end.month - 1 - 13, 12)
        start = end.replace(year=year, month=month_index + 1,
                            day=min(end.day, calendar.monthrange(year, month_index + 1)[1]))
    events, scans = [], []
    opener = urllib.request.build_opener(NoRedirect())
    if inputs.get('compare_account_sid'):
        expected = inputs['compare_account_sid']
        resource = inputs.get('current_resource_sid', '')
        if not re.fullmatch(r'AC[a-fA-F0-9]{32}', expected) or not re.fullmatch(r'PN[a-fA-F0-9]{32}', resource):
            raise ValueError('Exact nonsecret account context required.')
        query = urllib.parse.urlencode({'ResourceSid':resource, 'PageSize':1})
        request = urllib.request.Request('https://monitor.twilio.com/v1/Events?'+query, headers={'Authorization':auth,'Accept':'application/json'})
        with opener.open(request,timeout=25) as response:
            context = json.load(response)
        events = context.get('events', [])
        account = events[0].get('account_sid', '') if events and events[0].get('resource_sid') == resource else ''
        known = bool(re.fullmatch(r'AC[a-fA-F0-9]{32}', account))
        print(json.dumps({'status':'account_context_comparison','readOnly':True,'contextConfirmed':known,'sameCarrierAccount':account == expected if known else None,'carrierCallRequests':0,'messagesSent':0}))
        return 0
    if inputs.get('call_status_sids'):
        calls = inputs['call_status_sids'].split(',')
        resource = inputs.get('current_resource_sid', '')
        if not 1 <= len(calls) <= 4 or len(set(calls)) != len(calls) or any(not re.fullmatch(r'CA[a-fA-F0-9]{32}', s) for s in calls) or not re.fullmatch(r'PN[a-fA-F0-9]{32}', resource):
            raise ValueError('Exact bounded carrier references required.')
        query = urllib.parse.urlencode({'ResourceSid':resource, 'PageSize':1})
        request = urllib.request.Request('https://monitor.twilio.com/v1/Events?'+query, headers={'Authorization':auth,'Accept':'application/json'})
        with opener.open(request,timeout=25) as response:
            context = json.load(response)
        events = context.get('events', [])
        account = events[0].get('account_sid', '') if events and events[0].get('resource_sid') == resource else ''
        if not re.fullmatch(r'AC[a-fA-F0-9]{32}', account):
            print(json.dumps({'status':'account_context_not_confirmed','readOnly':True,'callsPlaced':0}))
            return 1
        rows = []
        for index, sid in enumerate(calls):
            request = urllib.request.Request('https://api.twilio.com/2010-04-01/Accounts/'+account+'/Calls/'+sid+'.json',
                headers={'Authorization':auth,'Accept':'application/json'})
            try:
                with opener.open(request,timeout=25) as response:
                    body = json.load(response)
                    exact = body.get('sid') == sid and body.get('account_sid') == account
                    state = body.get('status') if body.get('status') in ['queued','ringing','in-progress','completed','busy','failed','no-answer','canceled'] else 'unrecognized'
                    parent = body.get('parent_call_sid')
                    rows.append({'inputIndex':index,'httpStatus':response.status,'exactRecordVerified':exact,
                        'status':state if exact else 'unconfirmed','parentInputIndex':calls.index(parent) if exact and parent in calls else None,
                        'otherParentPresent':bool(parent) if exact else None})
            except urllib.error.HTTPError as error:
                rows.append({'inputIndex':index,'httpStatus':error.code,'exactRecordVerified':False})
                if error.code in [401,403]:
                    break  # One denied request is enough; no repeated authentication attempts.
        report = {'status':'call_read_completed','readOnly':True,'requestedCount':len(calls),'attemptedCount':len(rows),'rows':rows,'callsPlaced':0,'messagesSent':0,'automaticRetry':False}
        print(json.dumps(report,indent=2))
        with open(os.environ.get('GITHUB_STEP_SUMMARY', os.devnull), 'a') as f:
            f.write('```json\n'+json.dumps(report,indent=2)+'\n```\n')
        return 0
    if inputs.get('message_status_sid'):
        message = inputs['message_status_sid']
        resource = inputs.get('current_resource_sid', '')
        if not re.fullmatch(r'SM[a-fA-F0-9]{32}', message) or not re.fullmatch(r'PN[a-fA-F0-9]{32}', resource):
            raise ValueError('Exact saved references required.')
        query = urllib.parse.urlencode({'ResourceSid':resource, 'PageSize':1})
        request = urllib.request.Request('https://monitor.twilio.com/v1/Events?'+query, headers={'Authorization':auth,'Accept':'application/json'})
        with opener.open(request,timeout=25) as response:
            context = json.load(response)
        events = context.get('events', [])
        account = events[0].get('account_sid', '') if events and events[0].get('resource_sid') == resource else ''
        if not re.fullmatch(r'AC[a-fA-F0-9]{32}', account):
            print(json.dumps({'status':'account_context_not_confirmed','readOnly':True,'messagesSent':0}))
            return 1
        request = urllib.request.Request('https://api.twilio.com/2010-04-01/Accounts/'+account+'/Messages/'+message+'.json',
            headers={'Authorization':auth,'Accept':'application/json'})
        try:
            with opener.open(request,timeout=25) as response:
                body=json.load(response)
                exact=body.get('sid') == message and body.get('account_sid') == account
                state=body.get('status') if body.get('status') in ['accepted','scheduled','queued','sending','sent','delivered','undelivered','failed','canceled','received','read'] else 'unrecognized'
                report={'status':'message_read_completed','readOnly':True,'httpStatus':response.status,'exactRecordVerified':exact,
                    'deliveryStatus':state if exact else 'unconfirmed','providerErrorCode':body.get('error_code') if isinstance(body.get('error_code'),int) else None,'messagesSent':0,'replayed':False}
        except urllib.error.HTTPError as error:
            report={'status':'message_read_unavailable','readOnly':True,'httpStatus':error.code,'exactRecordVerified':False,'messagesSent':0,'replayed':False}
        print(json.dumps(report,indent=2))
        with open(os.environ.get('GITHUB_STEP_SUMMARY', os.devnull), 'a') as f:
            f.write('```json\n'+json.dumps(report,indent=2)+'\n```\n')
        return 0
    if inputs.get('retention_probe') == 'true':
        results = []
        for label, lower, upper in [('recent', end - dt.timedelta(days=30), end),
                                     ('older_only', end - dt.timedelta(days=395), end - dt.timedelta(days=31))]:
            query = urllib.parse.urlencode({'StartDate': lower.isoformat(), 'EndDate': upper.isoformat(), 'PageSize': 100})
            url = 'https://monitor.twilio.com/v1/Events?' + query
            pages = total = outside = 0
            oldest = newest = None
            types = {}
            error_status = None
            while url and pages < 100:
                parsed = urllib.parse.urlsplit(url)
                if parsed.scheme != 'https' or parsed.netloc != 'monitor.twilio.com' or parsed.path != '/v1/Events':
                    raise ValueError('Unexpected pagination destination.')
                req = urllib.request.Request(url, headers={'Authorization': auth, 'Accept': 'application/json'})
                try:
                    with opener.open(req, timeout=25) as response:
                        payload = json.load(response)
                except urllib.error.HTTPError as error:
                    error_status = error.code
                    break
                pages += 1
                for event in payload.get('events', []):
                    when = dt.datetime.fromisoformat(event['event_date'].replace('Z', '+00:00'))
                    total += 1
                    outside += not (lower <= when <= upper)
                    oldest = min(oldest, when) if oldest else when
                    newest = max(newest, when) if newest else when
                    kind = event.get('event_type', 'unknown')
                    types[kind] = types.get(kind, 0) + 1
                url = payload.get('meta', {}).get('next_page_url')
            results.append({'window': label, 'start': lower.isoformat(), 'end': upper.isoformat(),
                'pages': pages, 'events': total, 'outside_requested_window': outside,
                'oldest_returned': oldest.isoformat() if oldest else None,
                'newest_returned': newest.isoformat() if newest else None, 'event_types': types,
                'http_error': error_status, 'pagination_complete': not bool(url)})
        report = {'status': 'retention_probe_completed', 'windows': results,
                  'limitation': 'Availability test only; no subscription entitlement was read. Empty old results alone cannot prove a configured retention limit.'}
        print(json.dumps(report, indent=2))
        with open(os.environ.get('GITHUB_STEP_SUMMARY', os.devnull), 'a') as f:
            f.write('### Audit availability probe\n```json\n' + json.dumps(report, indent=2) + '\n```\n')
        return 0
    for kind in ('phone-number.created', 'phone-number.deleted'):
        query = urllib.parse.urlencode({'EventType': kind, 'StartDate': start.isoformat(),
                                       'EndDate': end.isoformat(), 'PageSize': 100})
        url = 'https://monitor.twilio.com/v1/Events?' + query
        pages = count = 0
        while url and pages < 100:
            parsed = urllib.parse.urlsplit(url)
            if parsed.scheme != 'https' or parsed.netloc != 'monitor.twilio.com' or parsed.path != '/v1/Events':
                raise ValueError('Unexpected pagination destination; stopped.')
            req = urllib.request.Request(url, headers={'Authorization': auth, 'Accept': 'application/json'})
            try:
                with opener.open(req, timeout=25) as response:
                    payload = json.load(response)
            except urllib.error.HTTPError as error:
                print(json.dumps({'status': 'access_failed', 'http_status': error.code,
                                  'scan_complete': False}))
                return 1
            pages += 1
            for event in payload.get('events', []):
                count += 1
                if event.get('event_type') != kind:
                    raise ValueError('Unexpected event type; stopped.')
                events.append(event)
            url = payload.get('meta', {}).get('next_page_url')
        scans.append({'type': kind, 'pages': pages, 'events_scanned': count, 'pagination_complete': not bool(url)})
    def contains_number(event):
        # Match whole phone strings, including common display punctuation.
        pattern = r'(?<!\d)\+?' + r'[\s().-]*'.join(target[1:]) + r'(?!\d)'
        return bool(re.search(pattern, json.dumps(event.get('event_data', {})) + ' ' + str(event.get('description') or '')))
    current_sid = inputs.get('current_resource_sid', '')
    if current_sid and not re.fullmatch(r'PN[a-fA-F0-9]{32}', current_sid):
        raise ValueError('Invalid resource reference.')
    known = {e.get('resource_sid') for e in events if contains_number(e)} - {None}
    if current_sid:
        known.add(current_sid)
    matched = [e for e in events if contains_number(e) or e.get('resource_sid') in known]
    report = {'status': 'read_completed', 'window_start': start.isoformat(), 'window_end': end.isoformat(),
              'scans': scans, 'known_purchase_found': any(e.get('resource_sid') == current_sid for e in events) if current_sid else None,
              'events_with_phone_value': sum(contains_number(e) for e in events),
              'matching_events': [{'type': e.get('event_type'), 'date': e.get('event_date'),
                 'resource_reference': hashlib.sha256(str(e.get('resource_sid')).encode()).hexdigest()[:16],
                 'source': e.get('source')} for e in matched],
              'limits': ['Only the authenticated account and requested date window were searched; older availability depends on Twilio retention.',
                        'Events without a phone value or a linked known resource cannot establish earlier ownership.',
                        'No matching event does not prove no earlier purchase or release.']}
    print(json.dumps(report, indent=2))
    with open(os.environ.get('GITHUB_STEP_SUMMARY', os.devnull), 'a') as f:
        f.write('### Read-only phone audit\n```json\n' + json.dumps(report, indent=2) + '\n```\n')
    return 0 if all(s['pagination_complete'] for s in scans) else 1


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except Exception:
        print(json.dumps({'status': 'audit_read_failed', 'scan_complete': False}))
        raise SystemExit(1)
