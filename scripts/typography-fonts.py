"""Acquire or verify the pinned, unmodified OFL fonts used by Typography Studio."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from urllib.parse import quote
from urllib.request import urlopen

from fontTools.ttLib import TTFont, TTLibError

ROOT = Path('assets/typography-fonts')
LEDGER = Path('TYPOGRAPHY_VERIFICATION.json')
MANIFEST = Path('src/typography/fonts.json')
GLYPHS = ''.join(map(chr, range(32, 127))) + '‘’“”–—'
REQUIRED_GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 !?,.:;-\"\'‘’“”–—'
GROUPS = {
    'Modern Technology': 'inter spacegrotesk outfit sora manrope urbanist onest dmsans plusjakartasans figtree geist instrumentSans readexpro sansations rubik albertSans', 
    'Premium Editorial': 'playfairdisplay cormorantgaramond newsreader librescaslontext fraunces lora literata sourceSerif4 literata vollkorn cardo crimsonpro youngserif lustria spectral notoserif',
    'Futuristic': 'orbitron exo2 rajdhani chakraPetch syncopate michroma audiowide oxanium aldritch mechanoid blackopsone wallpoet quantico iceland sIceland geo',
    'Cinematic': 'cinzel marcellus forum italianno pratararata bodonimoda baskervville rosarivo cormorantInfant gorditas cormorant ebgaramond oldstandardtt aboreto inknutantiqua',
    'Minimalist': 'jost raleway assistant mulish publicSans barlow hind workSans poiretone overallextrastuff spectralSc cabin catamaran karla encodesans dmSans kleeone metrophobic gudea',
    'Bold Headlines': 'bebasneue oswald anton antonsc archivoBlack bangers passionone russoone alfaSlabOne paytoneone lilitaone titilliumweb teko heavierthanheaven barlowcondensed leagueSpartan',
    'Professional News': 'ibmplexsans sourceSans3 notosans roboto robotoCondensed heebo frankruhllibre figtree lato overpass cabinCondensed urbanist archivo kanit montserrat',
    'Cybersecurity': 'saira sairacondensed sharetech sharetechmono ibmplexsanscondensed chivo electrolize expletussans tomorrow vidaloka rubikmonoone sairaextracondensed chivoMono rowdies',
    'Gaming': 'pressstart2p silkscreen vt323 pixelifysans chakraPetch changa bigshoulders bigshouldersstencil luckiestguy bungee bungeeshade bungeeinline freckleface metalmania',
    'Documentary': 'crimsontext libreBaskerville merriweather alegreya alegreyaSans petrona gelasio libreCaslonDisplay vollkornsc quattrocento quattrocentosans gentiumbookplus gentiumplus bitter',
    'Geometric': 'poppins montserrat nunito nunitoSans josefinsans josefinslab quicksand comfortaa lexend lexenddeca hindmadurai leagueSpartan geometricSans ralewayEncode dmmono',
    'Elegant Serif': 'cormorantsc elsiefontface elsie grenze grenzegotisch oraniemba aromando abhyudaya almendra alices alice asul garamond beiruti arapey cormorantunicase tinos alice abel radioactive',
    'Modern Sans Serif': 'opensans nunitosans commissioner athiti beVietNamPro darkergrotesque hankenGrotesk epilogue librefranklin redHatDisplay redhattext oxygen meddon fusionpixel global sans antonio marian raleway dmsans arimo allerta didactgothic signika signikanegative wembley firaSans firaSansCondensed firaSansExtraCondensed dSofia mavenpro prompt sarabun mPlus1 sansita sansitaswashed mochiyPopOne',
    'Monospace': 'ibmplexmono spacemono sourcecodepro jetbrainsmono firacode firamono robotomono inconsolata anonymouspro ubuntuMono geIstMono sono martianmono fragmentMono redditmono iosevka cousinE monofett monospace',
    'Creative Display': 'bricolagegrotesque anybody unbounded rubikwetpaint rubikdirt rampartone climatecrisis fasthand sigmarone rubikGlitch arsenal pIedrapiedra limelight modak righteous monoton majorMonoDisplay mysteryquest fascinateinline akronim lobster pacifico museomoderno wallpoet zenDots zillaSlab zillaSlabHighlight zazil zalandoSansExpanded zeyada yesteryear yatraOne coda codacaption sophie noresly',
}
REQUIRED = set('poppins montserrat inter spacegrotesk outfit sora manrope bebasneue orbitron exo2 rajdhani oswald anton urbanist newsreader cinzel cormorantgaramond playfairdisplay bricolagegrotesque lora ibmplexmono'.split())


def download(url):
    cache = Path('/tmp/y4-ofl-downloads')
    cache.mkdir(exist_ok=True)
    path = cache / sha256(url.encode()).hexdigest()
    if path.is_file():
        return path.read_bytes()
    with urlopen(url, timeout=25) as response:
        data = response.read(2 * 1024 * 1024 + 1)
    path.write_bytes(data)
    return data


def font_details(data):
    with TTFont(BytesIO(data)) as font:
        cmap = font.getBestCmap()
        if not all(ord(char) in cmap for char in REQUIRED_GLYPHS):
            return None
        family = font['name'].getBestFamilyName()
        units = font['head'].unitsPerEm
        widths = [round(font['hmtx'][cmap[ord(char)]][0] * 1000 / units) if ord(char) in cmap else 650 for char in GLYPHS]
        weight = font['OS/2'].usWeightClass
        axis = next((a for a in font['fvar'].axes if a.axisTag == 'wght'), None) if 'fvar' in font else None
        return family, widths, [int(axis.minValue), int(axis.maxValue)] if axis else [weight, weight]


def acquire(index):
    tree = json.loads(index.read_text())
    revision = tree['sha']
    files = {item['path'] for item in tree['tree']}
    categories = {}
    for category, slugs in GROUPS.items():
        for slug in slugs.lower().split():
            categories.setdefault(slug, category)
    candidates = []
    for path in sorted(files):
        folder, _, filename = path.rpartition('/')
        slug = folder.removeprefix('ofl/')
        if slug not in categories or folder + '/OFL.txt' not in files:
            continue
        if filename.endswith('.ttf') and 'Italic' not in filename and not re.search('Thin|Light|Medium|SemiBold|ExtraBold|Black', filename):
            candidates.append((slug, path))
    selected = {}
    for slug, path in candidates:
        filename = path.split('/')[-1]
        rank = 0 if '[' in filename else 1 if '-Bold' in filename else 2
        if slug not in selected or rank < selected[slug][0]:
            selected[slug] = rank, path

    def fetch(item):
        slug, (_, path) = item
        base = 'https://raw.githubusercontent.com/google/fonts/' + revision + '/'
        data = download(base + quote(path))
        license_data = download(base + quote(path.rsplit('/', 1)[0] + '/OFL.txt'))
        if len(data) > 2 * 1024 * 1024:
            return None
        try:
            details = font_details(data)
        except TTLibError:
            return None
        if not details or b'SIL OPEN FONT LICENSE' not in license_data.upper():
            return None
        family, widths, weights = details
        return ({'id': slug, 'name': family, 'category': categories[slug], 'widths': widths, 'weights': weights},
                {'id': slug, 'source': path, 'fontHash': sha256(data).hexdigest(), 'licenseHash': sha256(license_data).hexdigest()},
                data, license_data)

    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(filter(None, pool.map(fetch, sorted(selected.items(), key=lambda item: (item[0] not in REQUIRED, item[0])))))
    unique = {}
    for result in results:
        unique.setdefault(result[0]['name'].casefold(), result)
    results = list(unique.values())[:200]
    passed = {row[0]['id'] for row in results}
    print(f'{len(results)} glyph-checked font families; requested IDs missing: {sorted(REQUIRED - passed)}')
    ROOT.mkdir(parents=True, exist_ok=True)
    for old in (*ROOT.glob('*.ttf'), *ROOT.glob('*.OFL.txt')):
        slug = old.name.split('.')[0]
        if slug not in passed:
            old.unlink()
    for font, _, data, license_data in results:
        (ROOT / (font['id'] + '.ttf')).write_bytes(data)
        (ROOT / (font['id'] + '.OFL.txt')).write_bytes(license_data)
    MANIFEST.write_text(json.dumps([r[0] for r in sorted(results, key=lambda x: x[0]['name'])], separators=(',', ':')) + '\n')
    LEDGER.write_text(json.dumps({'upstreamRevision': revision, 'glyphs': REQUIRED_GLYPHS, 'metricGlyphs': GLYPHS, 'fonts': [r[1] for r in results]}, indent=2) + '\n')


def verify():
    ledger = json.loads(LEDGER.read_text())
    fonts = {font['id']: font for font in json.loads(MANIFEST.read_text())}
    assert ledger['glyphs'] == REQUIRED_GLYPHS and ledger['metricGlyphs'] == GLYPHS
    assert len(fonts) == len({font['name'].casefold() for font in fonts.values()}) == len(ledger['fonts'])
    for row in ledger['fonts']:
        slug = row['id']
        data = (ROOT / (slug + '.ttf')).read_bytes()
        license_data = (ROOT / (slug + '.OFL.txt')).read_bytes()
        font = fonts[slug]
        assert font_details(data) == (font['name'], font['widths'], font['weights']), slug
        assert b'SIL OPEN FONT LICENSE' in license_data.upper()
        assert sha256(data).hexdigest() == row['fontHash'] and sha256(license_data).hexdigest() == row['licenseHash'], slug
    print(f'Verified {len(fonts)} individual family files, OFL notices and Somali/English glyph coverage.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--acquire', type=Path, metavar='PINNED_GITHUB_TREE_JSON')
    parser.add_argument('--inspect', type=Path, metavar='LOCAL_FONT')
    args = parser.parse_args()
    if args.inspect:
        import resource
        resource.setrlimit(resource.RLIMIT_AS, (256 * 1024 * 1024,) * 2)
        resource.setrlimit(resource.RLIMIT_CPU, (3, 3))
        source = args.inspect
        if source.stat().st_size > 2 * 1024 * 1024:
            raise SystemExit('Font is too large.')
        details = font_details(source.read_bytes())
        if not details:
            raise SystemExit('Required Somali and English glyphs are missing.')
        name, widths, weights = details
        print(json.dumps({'name': name, 'widths': widths, 'weights': weights}))
        raise SystemExit(0)
    if args.acquire:
        acquire(args.acquire)
    verify()
