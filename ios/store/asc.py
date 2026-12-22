# App Store Connect 등록 정보 채우기 / 심사 제출
# .github/workflows/ios-store.yml 에서 실행. 필요한 환경변수: KID, ISS, P8 (API 키, '앱 관리' 권한)
# 글(설명·키워드·프로모션 텍스트)은 docs/store/appstore.md 에서, 스크린샷은 docs/store/appstore-*.png 에서 가져와요.
# 앱 개인정보(데이터 수집) 답변은 API로 못 넣어서 App Store Connect 화면에서 직접 해야 해요.
import base64, glob, hashlib, json, os, re, sys, time
import jwt, requests

MODE = (sys.argv[1] if len(sys.argv) > 1 else 'fill').strip()
BUNDLE = 'app.gagyebu'
LOCALE = 'ko'
BUILD = os.environ.get('BUILD', '').strip()
SITE = 'https://asset-proxy-uhid.vercel.app'
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
API = 'https://api.appstoreconnect.apple.com'
LOG = []


def say(msg):
    print(msg, flush=True)
    LOG.append(msg)


def token():
    key = base64.b64decode(os.environ['P8']).decode()
    now = int(time.time())
    return jwt.encode({'iss': os.environ['ISS'], 'iat': now, 'exp': now + 1100, 'aud': 'appstoreconnect-v1'},
                      key, algorithm='ES256', headers={'kid': os.environ['KID'], 'typ': 'JWT'})


S = requests.Session()
S.headers['Authorization'] = 'Bearer ' + token()


def call(method, path, body=None, ok=(200, 201, 204)):
    r = S.request(method, path if path.startswith('http') else API + path, json=body)
    if r.status_code not in ok:
        raise RuntimeError(f'{method} {path} → {r.status_code}: {r.text[:800]}')
    return r.json() if r.content else {}


def get(path):
    return call('GET', path)


def patch_drop_unknown(path, typ, rid, attrs, fill_required=False):
    """모르는 속성이 있으면 빼고 다시 (애플이 속성을 바꾸는 일이 잦아서)"""
    attrs = dict(attrs)
    for _ in range(40):
        r = S.patch(API + path, json={'data': {'type': typ, 'id': rid, 'attributes': attrs}})
        if r.status_code in (200, 204):
            return attrs
        need = re.findall(r"provide a value for the attribute '([A-Za-z]+)'", r.text)
        if need and fill_required:
            for n in need:
                # 필수 항목이 새로 생기면: 예/아니요면 아니요, 아니면 '없음' (그래도 안 되면 다음 시도에서 바꿈)
                attrs[n] = 'NONE' if attrs.get(n) is False else False
            continue
        wrong = re.findall(r'"/data/attributes/([A-Za-z]+)"', r.text) if 'INVALID' in r.text or 'not valid' in r.text else []
        if wrong and fill_required and all(w in attrs for w in wrong):
            for w in wrong:
                attrs[w] = 'NONE' if attrs[w] is False else False
            continue
        bad = re.findall(r"'([A-Za-z]+)' is not (?:a |an )?(?:valid|allowed|relationship|attribute)", r.text) or \
            re.findall(r'"/data/attributes/([A-Za-z]+)"', r.text)
        bad = [b for b in bad if b in attrs]
        if not bad:
            raise RuntimeError(f'PATCH {path} → {r.status_code}: {r.text[:800]}')
        for b in bad:
            attrs.pop(b, None)
    raise RuntimeError(f'PATCH {path}: 너무 많이 다시 시도함')


def md_block(md, title):
    i = md.index(title)
    a = md.index('```', i)
    a = md.index('\n', a) + 1
    return md[a:md.index('```', a)].strip()


MD = open(os.path.join(ROOT, 'docs/store/appstore.md'), encoding='utf-8').read()
TEXT = {
    'promotionalText': md_block(MD, '**프로모션 텍스트'),
    'keywords': md_block(MD, '**키워드'),
    'description': md_block(MD, '**설명'),
    'supportUrl': f'{SITE}/terms.html',
    'marketingUrl': SITE,
}
SUBTITLE = re.search(r'\| 부제 \(30자\) \| (.+?) \|', MD).group(1).strip()
COPYRIGHT = re.search(r'\| 저작권 \| (.+?) \|', MD).group(1).strip()


def main():
    app = get(f'/v1/apps?filter[bundleId]={BUNDLE}')['data'][0]
    aid = app['id']
    say(f"앱: {app['attributes']['name']} ({aid})")
    if MODE == 'status':   # 읽기만: 빌드 처리 상태·테스트 그룹·심사 상태
        for b in get(f'/v1/builds?filter[app]={aid}&sort=-uploadedDate&limit=5')['data']:
            a = b['attributes']
            say(f"빌드 {a.get('version')}: {a.get('processingState')} · 올린 시각 {a.get('uploadedDate')} · 만료 {a.get('expired')} · 암호화 {a.get('usesNonExemptEncryption')}")
            try:
                d = get(f"/v1/builds/{b['id']}/buildBetaDetail")['data']['attributes']
                say(f"   테스트플라이트: 내부 {d.get('internalBuildState')} · 외부 {d.get('externalBuildState')}")
            except Exception as e:
                say(f'   테스트플라이트 상태 못 읽음 {e}')
        for g in get(f'/v1/apps/{aid}/betaGroups')['data']:
            ga = g['attributes']
            ids = [x['attributes'].get('version') for x in get(f"/v1/betaGroups/{g['id']}/builds?limit=10").get('data', [])]
            say(f"그룹 {ga.get('name')}: 내부 {ga.get('isInternalGroup')} · 모든 빌드 {ga.get('hasAccessToAllBuilds')} · 빌드 {ids}")
        for v in get(f'/v1/apps/{aid}/appStoreVersions?limit=3')['data']:
            say(f"버전 {v['attributes']['versionString']}: {v['attributes'].get('appStoreState')}")
        return

    # ── 앱 정보: 카테고리, 부제, 개인정보 처리방침 URL, 나이 등급
    infos = get(f'/v1/apps/{aid}/appInfos')['data']
    info = next((x for x in infos if x['attributes'].get('state') not in ('READY_FOR_DISTRIBUTION', 'READY_FOR_SALE')), infos[0])
    call('PATCH', f"/v1/appInfos/{info['id']}", {'data': {'type': 'appInfos', 'id': info['id'], 'relationships': {
        'primaryCategory': {'data': {'type': 'appCategories', 'id': 'FINANCE'}},
        'secondaryCategory': {'data': {'type': 'appCategories', 'id': 'LIFESTYLE'}}}}})
    say('✓ 카테고리: 금융 / 라이프스타일')
    for loc in get(f"/v1/appInfos/{info['id']}/appInfoLocalizations")['data']:
        if loc['attributes']['locale'].startswith(LOCALE):
            patch_drop_unknown(f"/v1/appInfoLocalizations/{loc['id']}", 'appInfoLocalizations', loc['id'],
                               {'subtitle': SUBTITLE, 'privacyPolicyUrl': f'{SITE}/privacy.html'})
            say(f'✓ 부제: {SUBTITLE} · 개인정보 처리방침 URL')
    age = get(f"/v1/appInfos/{info['id']}/ageRatingDeclaration")['data']
    NONE = 'NONE'
    kept = patch_drop_unknown(f"/v1/ageRatingDeclarations/{age['id']}", 'ageRatingDeclarations', age['id'], {
        'alcoholTobaccoOrDrugUseOrReferences': NONE, 'contests': NONE, 'gamblingSimulated': NONE,
        'gunsOrOtherWeapons': NONE, 'horrorOrFearThemes': NONE, 'matureOrSuggestiveThemes': NONE,
        'medicalOrTreatmentInformation': NONE, 'profanityOrCrudeHumor': NONE, 'sexualContentGraphicAndNudity': NONE,
        'sexualContentOrNudity': NONE, 'violenceCartoonOrFantasy': NONE, 'violenceRealistic': NONE,
        'violenceRealisticProlongedGraphicOrSadistic': NONE,
        'gambling': False, 'lootBox': False, 'unrestrictedWebAccess': False, 'messagingAndChat': False,
        'userGeneratedContent': False, 'advertising': False, 'parentalControls': False, 'ageAssurance': False,
        'healthOrWellnessTopics': False, 'socialMedia': False, 'kidsAgeBand': None,
    }, fill_required=True)
    say(f'✓ 나이 등급 설문: 모두 없음 ({len(kept)}개 항목)')

    # ── 앱: 제3자 콘텐츠 없음
    try:
        call('PATCH', f'/v1/apps/{aid}', {'data': {'type': 'apps', 'id': aid, 'attributes': {'contentRightsDeclaration': 'DOES_NOT_USE_THIRD_PARTY_CONTENT'}}})
        say('✓ 콘텐츠 권한: 제3자 콘텐츠 없음')
    except RuntimeError as e:
        say(f'△ 콘텐츠 권한: {e}')

    # ── 가격: 무료
    try:
        cur = S.get(f'{API}/v1/apps/{aid}/appPriceSchedule/manualPrices?include=appPricePoint&limit=5')
        cp = [x['attributes'].get('customerPrice') for x in (cur.json().get('included') or []) if x['type'] == 'appPricePoints'] if cur.status_code == 200 else []
        if cp:
            say(f'✓ 가격: 이미 정해져 있음 (판매가 {", ".join(cp)})')
        else:
            pts = get(f'/v1/apps/{aid}/appPricePoints?filter[territory]=KOR&limit=200')['data']
            free = next(p for p in pts if float(p['attributes']['customerPrice']) == 0)
            call('POST', '/v1/appPriceSchedules', {
                'data': {'type': 'appPriceSchedules', 'relationships': {
                    'app': {'data': {'type': 'apps', 'id': aid}},
                    'baseTerritory': {'data': {'type': 'territories', 'id': 'KOR'}},
                    'manualPrices': {'data': [{'type': 'appPrices', 'id': '${p0}'}]}}},
                'included': [{'type': 'appPrices', 'id': '${p0}', 'attributes': {'startDate': None},
                              'relationships': {'appPricePoint': {'data': {'type': 'appPricePoints', 'id': free['id']}}}}]})
            say('✓ 가격: 무료')
    except Exception as e:
        say(f'△ 가격: {e}')

    # ── 판매 국가: 대한민국만 (아직 안 정했을 때만)
    try:
        have = S.get(f'{API}/v1/apps/{aid}/appAvailabilityV2')
        if have.status_code == 200 and have.json().get('data'):
            say('✓ 판매 국가: 이미 정해져 있음 (그대로 둠)')
        else:
            ters = []
            url = '/v1/territories?limit=200'
            while url:
                page = get(url)
                ters += [t['id'] for t in page['data']]
                url = page.get('links', {}).get('next')
            call('POST', '/v2/appAvailabilities', {
                'data': {'type': 'appAvailabilities', 'attributes': {'availableInNewTerritories': False}, 'relationships': {
                    'app': {'data': {'type': 'apps', 'id': aid}},
                    'territoryAvailabilities': {'data': [{'type': 'territoryAvailabilities', 'id': '${t%s}' % t} for t in ters]}}},
                'included': [{'type': 'territoryAvailabilities', 'id': '${t%s}' % t, 'attributes': {'available': t == 'KOR'},
                              'relationships': {'territory': {'data': {'type': 'territories', 'id': t}}}} for t in ters]})
            say('✓ 판매 국가: 대한민국')
    except Exception as e:
        say(f'△ 판매 국가: {e}')

    # ── 버전 1.0
    vers = get(f'/v1/apps/{aid}/appStoreVersions?filter[platform]=IOS&limit=20')['data']
    ver = next((v for v in vers if v['attributes']['appStoreState'] in ('PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED')), None)
    if not ver:
        states = ', '.join(f"{v['attributes']['versionString']}={v['attributes']['appStoreState']}" for v in vers)
        say(f'버전: 고칠 수 있는 버전이 없어요 ({states})')
        return
    vid = ver['id']
    say(f"버전: {ver['attributes']['versionString']} ({ver['attributes']['appStoreState']})")

    # 빌드: 지정한 번호, 없으면 처리 끝난 가장 최근 빌드
    q = f'/v1/builds?filter[app]={aid}&filter[processingState]=VALID&sort=-uploadedDate&limit=10&include=preReleaseVersion'
    if BUILD:
        q += f'&filter[version]={BUILD}'
    bres = get(q)
    if not bres['data']:
        raise RuntimeError(f'쓸 수 있는 빌드가 없어요 (빌드 {BUILD or "최근"})')
    build = bres['data'][0]
    pre = next((x for x in bres.get('included', []) if x['type'] == 'preReleaseVersions'
                and x['id'] == build['relationships']['preReleaseVersion']['data']['id']), None)
    bver = pre['attributes']['version'] if pre else None
    attrs = {'copyright': COPYRIGHT, 'releaseType': 'MANUAL'}
    if bver and bver != ver['attributes']['versionString']:
        attrs['versionString'] = bver
    patch_drop_unknown(f'/v1/appStoreVersions/{vid}', 'appStoreVersions', vid, attrs)
    say(f"✓ 저작권: {COPYRIGHT} · 출시: 승인 후 직접 출시" + (f" · 버전 이름 {bver}" if 'versionString' in attrs else ''))
    call('PATCH', f'/v1/appStoreVersions/{vid}/relationships/build', {'data': {'type': 'builds', 'id': build['id']}})
    say(f"✓ 빌드: {build['attributes']['version']} (앱 버전 {bver})")
    if build['attributes'].get('usesNonExemptEncryption') is None:
        try:
            call('PATCH', f"/v1/builds/{build['id']}", {'data': {'type': 'builds', 'id': build['id'], 'attributes': {'usesNonExemptEncryption': False}}})
            say('✓ 수출 규정: 표준 암호화만 사용')
        except RuntimeError as e:
            say(f'△ 수출 규정: {e}')

    # 글 (한국어)
    locs = get(f'/v1/appStoreVersions/{vid}/appStoreVersionLocalizations')['data']
    loc = next((l for l in locs if l['attributes']['locale'].startswith(LOCALE)), None)
    if not loc:
        loc = call('POST', '/v1/appStoreVersionLocalizations', {'data': {'type': 'appStoreVersionLocalizations',
              'attributes': {'locale': LOCALE, **TEXT}, 'relationships': {'appStoreVersion': {'data': {'type': 'appStoreVersions', 'id': vid}}}}})['data']
    else:
        patch_drop_unknown(f"/v1/appStoreVersionLocalizations/{loc['id']}", 'appStoreVersionLocalizations', loc['id'], TEXT)
    say(f"✓ 설명 {len(TEXT['description'])}자 · 키워드 · 프로모션 텍스트 · 지원/마케팅 URL")

    # 스크린샷 (6.9형)
    files = sorted(glob.glob(os.path.join(ROOT, 'docs/store/appstore-*.png')))
    sets = get(f"/v1/appStoreVersionLocalizations/{loc['id']}/appScreenshotSets?include=appScreenshots")
    shots_by_set = {x['id']: x for x in sets.get('included', [])}
    target = None
    for t in ('APP_IPHONE_67',):
        target = next((s for s in sets['data'] if s['attributes']['screenshotDisplayType'] == t), None)
        if target:
            break
    if not target:
        target = call('POST', '/v1/appScreenshotSets', {'data': {'type': 'appScreenshotSets', 'attributes': {'screenshotDisplayType': 'APP_IPHONE_67'},
                      'relationships': {'appStoreVersionLocalization': {'data': {'type': 'appStoreVersionLocalizations', 'id': loc['id']}}}}})['data']
    existing = [shots_by_set.get(r['id']) for r in (target.get('relationships', {}).get('appScreenshots', {}).get('data') or [])]
    names = [os.path.basename(f) for f in files]
    if [e['attributes'].get('fileName') for e in existing if e] == names and all(
            e['attributes'].get('assetDeliveryState', {}).get('state') == 'COMPLETE' for e in existing if e):
        say(f'✓ 스크린샷: 이미 {len(names)}장 (그대로 둠)')
    else:
        for e in existing:
            if e:
                call('DELETE', f"/v1/appScreenshots/{e['id']}")
        for f in files:
            data = open(f, 'rb').read()
            shot = call('POST', '/v1/appScreenshots', {'data': {'type': 'appScreenshots', 'attributes': {'fileName': os.path.basename(f), 'fileSize': len(data)},
                        'relationships': {'appScreenshotSet': {'data': {'type': 'appScreenshotSets', 'id': target['id']}}}}})['data']
            for op in shot['attributes']['uploadOperations']:
                h = {x['name']: x['value'] for x in op.get('requestHeaders', [])}
                r = requests.request(op['method'], op['url'], headers=h, data=data[op['offset']:op['offset'] + op['length']])
                if r.status_code >= 300:
                    raise RuntimeError(f'스크린샷 올리기 실패 {r.status_code}')
            call('PATCH', f"/v1/appScreenshots/{shot['id']}", {'data': {'type': 'appScreenshots', 'id': shot['id'],
                 'attributes': {'uploaded': True, 'sourceFileChecksum': hashlib.md5(data).hexdigest()}}})
        say(f'✓ 스크린샷: {len(files)}장 올림 (6.9형)')

    # 심사 정보: 들어 있는지만 확인 (비밀번호는 출력 안 함)
    rd = S.get(f'{API}/v1/appStoreVersions/{vid}/appStoreReviewDetail')
    d = (rd.json().get('data') or {}).get('attributes', {}) if rd.status_code == 200 else {}
    say('✓ 심사 정보: 로그인 계정·연락처 있음' if d.get('demoAccountName') and d.get('contactEmail') else '△ 심사 정보: 로그인 계정이나 연락처가 비어 있어요')
    if d and not d.get('notes'):
        notes = md_block(MD, '- **메모**')
        notes = notes.split('(아래 앱 내 구입')[0].strip()
        call('PATCH', f"/v1/appStoreReviewDetails/{rd.json()['data']['id']}", {'data': {'type': 'appStoreReviewDetails', 'id': rd.json()['data']['id'], 'attributes': {'notes': notes}}})
        say('✓ 심사 메모 넣음')

    if MODE != 'submit':
        say('— 채우기만 했어요. 제출은 mode=submit 으로')
        return
    sub = call('POST', '/v1/reviewSubmissions', {'data': {'type': 'reviewSubmissions', 'attributes': {'platform': 'IOS'},
               'relationships': {'app': {'data': {'type': 'apps', 'id': aid}}}}})['data']
    call('POST', '/v1/reviewSubmissionItems', {'data': {'type': 'reviewSubmissionItems', 'relationships': {
        'reviewSubmission': {'data': {'type': 'reviewSubmissions', 'id': sub['id']}},
        'appStoreVersion': {'data': {'type': 'appStoreVersions', 'id': vid}}}}})
    call('PATCH', f"/v1/reviewSubmissions/{sub['id']}", {'data': {'type': 'reviewSubmissions', 'id': sub['id'], 'attributes': {'submitted': True}}})
    say('✓ 심사에 제출했어요')


try:
    main()
    ok = True
except Exception as e:
    say(f'✗ {e}')
    ok = False
with open(os.environ.get('GITHUB_STEP_SUMMARY', '/dev/null'), 'a') as f:
    f.write('## App Store Connect\n\n' + '\n'.join(f'- {l}' for l in LOG) + '\n')
sys.exit(0 if ok else 1)
