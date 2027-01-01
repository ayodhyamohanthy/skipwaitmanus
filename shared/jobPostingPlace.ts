// D-871 (SEO-job-posting-required-fields): Google's JobPosting structured data requires
// addressCountry on every jobLocation and applicantLocationRequirements on a remote posting.
// Pure and edge-safe: the Pages Function (functions/jobs/[id].ts) cannot import the server
// gazetteer, so this module carries the compact country, region and major-city tables it needs.
import { foldLocation, isPlaceholderLocation } from "./jobLocation";

export interface PostalAddress {
  readonly "@type": "PostalAddress";
  readonly addressLocality?: string;
  readonly addressRegion?: string;
  readonly addressCountry: string;
}

type Region = { readonly code: string | null; readonly country: string };
type RegionCandidate = { readonly code: string | null; readonly country: string };

function rows(table: string): readonly (readonly string[])[] {
  return table.split(";").map(row => row.trim()).filter(Boolean).map(row => row.split("|").map(part => part.trim()));
}

/** ISO 3166-1 alpha-2 code → English name (the gazetteer's country list, D-871). */
const COUNTRY_ROWS = `
AD|Andorra;AE|United Arab Emirates;AF|Afghanistan;AG|Antigua and Barbuda;AI|Anguilla;AL|Albania;AM|Armenia;AN|Netherlands Antilles;AO|Angola;AQ|Antarctica;AR|Argentina;AS|American Samoa;AT|Austria;
AU|Australia;AW|Aruba;AX|Aland Islands;AZ|Azerbaijan;BA|Bosnia and Herzegovina;BB|Barbados;BD|Bangladesh;BE|Belgium;BF|Burkina Faso;BG|Bulgaria;BH|Bahrain;BI|Burundi;BJ|Benin;BL|Saint Barthelemy;
BM|Bermuda;BN|Brunei;BO|Bolivia;BQ|Bonaire, Saint Eustatius and Saba;BR|Brazil;BS|Bahamas;BT|Bhutan;BV|Bouvet Island;BW|Botswana;BY|Belarus;BZ|Belize;CA|Canada;CC|Cocos Islands;
CD|Democratic Republic of the Congo;CF|Central African Republic;CG|Republic of the Congo;CH|Switzerland;CI|Ivory Coast;CK|Cook Islands;CL|Chile;CM|Cameroon;CN|China;CO|Colombia;CR|Costa Rica;
CS|Serbia and Montenegro;CU|Cuba;CV|Cabo Verde;CW|Curacao;CX|Christmas Island;CY|Cyprus;CZ|Czechia;DE|Germany;DJ|Djibouti;DK|Denmark;DM|Dominica;DO|Dominican Republic;DZ|Algeria;EC|Ecuador;EE|Estonia;
EG|Egypt;EH|Western Sahara;ER|Eritrea;ES|Spain;ET|Ethiopia;FI|Finland;FJ|Fiji;FK|Falkland Islands;FM|Micronesia;FO|Faroe Islands;FR|France;GA|Gabon;GB|United Kingdom;GD|Grenada;GE|Georgia;
GF|French Guiana;GG|Guernsey;GH|Ghana;GI|Gibraltar;GL|Greenland;GM|Gambia;GN|Guinea;GP|Guadeloupe;GQ|Equatorial Guinea;GR|Greece;GS|South Georgia and the South Sandwich Islands;GT|Guatemala;GU|Guam;
GW|Guinea-Bissau;GY|Guyana;HK|Hong Kong;HM|Heard Island and McDonald Islands;HN|Honduras;HR|Croatia;HT|Haiti;HU|Hungary;ID|Indonesia;IE|Ireland;IL|Israel;IM|Isle of Man;IN|India;
IO|British Indian Ocean Territory;IQ|Iraq;IR|Iran;IS|Iceland;IT|Italy;JE|Jersey;JM|Jamaica;JO|Jordan;JP|Japan;KE|Kenya;KG|Kyrgyzstan;KH|Cambodia;KI|Kiribati;KM|Comoros;KN|Saint Kitts and Nevis;
KP|North Korea;KR|South Korea;KW|Kuwait;KY|Cayman Islands;KZ|Kazakhstan;LA|Laos;LB|Lebanon;LC|Saint Lucia;LI|Liechtenstein;LK|Sri Lanka;LR|Liberia;LS|Lesotho;LT|Lithuania;LU|Luxembourg;LV|Latvia;
LY|Libya;MA|Morocco;MC|Monaco;MD|Moldova;ME|Montenegro;MF|Saint Martin;MG|Madagascar;MH|Marshall Islands;MK|North Macedonia;ML|Mali;MM|Myanmar;MN|Mongolia;MO|Macao;MP|Northern Mariana Islands;
MQ|Martinique;MR|Mauritania;MS|Montserrat;MT|Malta;MU|Mauritius;MV|Maldives;MW|Malawi;MX|Mexico;MY|Malaysia;MZ|Mozambique;NA|Namibia;NC|New Caledonia;NE|Niger;NF|Norfolk Island;NG|Nigeria;NI|Nicaragua;
NL|The Netherlands;NO|Norway;NP|Nepal;NR|Nauru;NU|Niue;NZ|New Zealand;OM|Oman;PA|Panama;PE|Peru;PF|French Polynesia;PG|Papua New Guinea;PH|Philippines;PK|Pakistan;PL|Poland;
PM|Saint Pierre and Miquelon;PN|Pitcairn;PR|Puerto Rico;PS|Palestinian Territory;PT|Portugal;PW|Palau;PY|Paraguay;QA|Qatar;RE|Reunion;RO|Romania;RS|Serbia;RU|Russia;RW|Rwanda;SA|Saudi Arabia;
SB|Solomon Islands;SC|Seychelles;SD|Sudan;SE|Sweden;SG|Singapore;SH|Saint Helena;SI|Slovenia;SJ|Svalbard and Jan Mayen;SK|Slovakia;SL|Sierra Leone;SM|San Marino;SN|Senegal;SO|Somalia;SR|Suriname;
SS|South Sudan;ST|Sao Tome and Principe;SV|El Salvador;SX|Sint Maarten;SY|Syria;SZ|Eswatini;TC|Turks and Caicos Islands;TD|Chad;TF|French Southern Territories;TG|Togo;TH|Thailand;TJ|Tajikistan;
TK|Tokelau;TL|Timor Leste;TM|Turkmenistan;TN|Tunisia;TO|Tonga;TR|Turkey;TT|Trinidad and Tobago;TV|Tuvalu;TW|Taiwan;TZ|Tanzania;UA|Ukraine;UG|Uganda;UM|United States Minor Outlying Islands;
US|United States;UY|Uruguay;UZ|Uzbekistan;VA|Vatican;VC|Saint Vincent and the Grenadines;VE|Venezuela;VG|British Virgin Islands;VI|U.S. Virgin Islands;VN|Vietnam;VU|Vanuatu;WF|Wallis and Futuna;
WS|Samoa;XK|Kosovo;YE|Yemen;YT|Mayotte;ZA|South Africa;ZM|Zambia;ZW|Zimbabwe
`;

const COUNTRY_NAME_BY_CODE = new Map<string, string>();
const COUNTRY_CODE_BY_NAME = new Map<string, string>();
for (const [code, name] of rows(COUNTRY_ROWS)) {
  COUNTRY_NAME_BY_CODE.set(code, name);
  COUNTRY_CODE_BY_NAME.set(foldLocation(name), code);
  COUNTRY_CODE_BY_NAME.set(code.toLowerCase(), code);
  const withoutThe = name.replace(/^The\s+/i, "");
  if (withoutThe !== name) COUNTRY_CODE_BY_NAME.set(foldLocation(withoutThe), code);
}

/** Everyday names that are not the ISO name: the D-854 short names and common local names. */
const COUNTRY_ALIASES: Readonly<Record<string, string>> = {
  "united states of america": "US", usa: "US", america: "US", "u s": "US", "u s a": "US",
  uk: "GB", "great britain": "GB", britain: "GB", "u k": "GB",
  uae: "AE", ksa: "SA", korea: "KR", "republic of korea": "KR", "czech republic": "CZ",
  turkiye: "TR", holland: "NL", netherlands: "NL", deutschland: "DE", duitsland: "DE", nederland: "NL",
  belgie: "BE", belgique: "BE", schweiz: "CH", suisse: "CH", svizzera: "CH", osterreich: "AT",
  polska: "PL", espana: "ES", danmark: "DK", brasil: "BR", italia: "IT", italie: "IT",
  sverige: "SE", norge: "NO", suomi: "FI", cesko: "CZ", romania: "RO", slovenija: "SI",
  "verenigd koninkrijk": "GB", magyarorszag: "HU", srbija: "RS", hrvatska: "HR",
  "bosna i hercegovina": "BA", shqiperia: "AL", "russian federation": "RU", "viet nam": "VN",
  macau: "MO", "cape verde": "CV", swaziland: "SZ", palestine: "PS", "vatican city": "VA",
  "cote d ivoire": "CI", "the netherlands": "NL", "the bahamas": "BS", "the gambia": "GM",
};
for (const [name, code] of Object.entries(COUNTRY_ALIASES)) COUNTRY_CODE_BY_NAME.set(foldLocation(name), code);

/** State, province and nation rows: `CODE|Name|Country` for coded regions, `Name|Country` otherwise. */
const REGION_ROWS = `
AL|Alabama|US;AK|Alaska|US;AZ|Arizona|US;AR|Arkansas|US;CA|California|US;CO|Colorado|US;CT|Connecticut|US;DE|Delaware|US;FL|Florida|US;GA|Georgia|US;HI|Hawaii|US;ID|Idaho|US;IL|Illinois|US;
IN|Indiana|US;IA|Iowa|US;KS|Kansas|US;KY|Kentucky|US;LA|Louisiana|US;ME|Maine|US;MD|Maryland|US;MA|Massachusetts|US;MI|Michigan|US;MN|Minnesota|US;MS|Mississippi|US;MO|Missouri|US;MT|Montana|US;
NE|Nebraska|US;NV|Nevada|US;NH|New Hampshire|US;NJ|New Jersey|US;NM|New Mexico|US;NY|New York|US;NC|North Carolina|US;ND|North Dakota|US;OH|Ohio|US;OK|Oklahoma|US;OR|Oregon|US;PA|Pennsylvania|US;
RI|Rhode Island|US;SC|South Carolina|US;SD|South Dakota|US;TN|Tennessee|US;TX|Texas|US;UT|Utah|US;VT|Vermont|US;VA|Virginia|US;WA|Washington|US;WV|West Virginia|US;WI|Wisconsin|US;WY|Wyoming|US;
DC|District of Columbia|US;AB|Alberta|CA;BC|British Columbia|CA;MB|Manitoba|CA;NB|New Brunswick|CA;NL|Newfoundland and Labrador|CA;NS|Nova Scotia|CA;NT|Northwest Territories|CA;NU|Nunavut|CA;
ON|Ontario|CA;PE|Prince Edward Island|CA;QC|Quebec|CA;SK|Saskatchewan|CA;YT|Yukon|CA;NSW|New South Wales|AU;VIC|Victoria|AU;QLD|Queensland|AU;WA|Western Australia|AU;SA|South Australia|AU;
TAS|Tasmania|AU;ACT|Australian Capital Territory|AU;NT|Northern Territory|AU;DR|Drenthe|NL;FL|Flevoland|NL;FR|Friesland|NL;GE|Gelderland|NL;GR|Groningen|NL;LI|Limburg|NL;NB|North Brabant|NL;
NH|North Holland|NL;OV|Overijssel|NL;UT|Utrecht|NL;ZE|Zeeland|NL;ZH|South Holland|NL;SP|São Paulo|BR;England|GB;Scotland|GB;Wales|GB;Northern Ireland|GB;Andhra Pradesh|IN;Arunachal Pradesh|IN;Assam|IN;
Bihar|IN;Chhattisgarh|IN;Goa|IN;Gujarat|IN;Haryana|IN;Himachal Pradesh|IN;Jharkhand|IN;Karnataka|IN;Kerala|IN;Madhya Pradesh|IN;Maharashtra|IN;Manipur|IN;Meghalaya|IN;Mizoram|IN;Nagaland|IN;Odisha|IN;
Punjab|IN;Rajasthan|IN;Sikkim|IN;Tamil Nadu|IN;Telangana|IN;Tripura|IN;Uttar Pradesh|IN;Uttarakhand|IN;West Bengal|IN;Delhi|IN;Jammu and Kashmir|IN;Ladakh|IN;Chandigarh|IN;Puducherry|IN;
Baden-Württemberg|DE;Bavaria|DE;Berlin|DE;Brandenburg|DE;Bremen|DE;Hamburg|DE;Hesse|DE;Lower Saxony|DE;Mecklenburg-Vorpommern|DE;North Rhine-Westphalia|DE;Rhineland-Palatinate|DE;Saarland|DE;Saxony|DE;
Saxony-Anhalt|DE;Schleswig-Holstein|DE;Thuringia|DE
`;

const REGION_BY_NAME = new Map<string, Region>();
const REGION_BY_CODE = new Map<string, RegionCandidate[]>();
for (const parts of rows(REGION_ROWS)) {
  if (parts.length === 3) {
    const [code, name, country] = parts;
    REGION_BY_NAME.set(foldLocation(name), { code, country });
    const list = REGION_BY_CODE.get(code) ?? [];
    list.push({ code, country });
    REGION_BY_CODE.set(code, list);
  } else {
    const [name, country] = parts;
    REGION_BY_NAME.set(foldLocation(name), { code: null, country });
  }
}

/** Major cities and metro names → ISO country code (folded name:code rows, D-871). */
const CITY_ROWS = `
aalborg:DK;aalsmeer:NL;abidjan:CI;abobo:CI;abomey calavi:BJ;abu dhabi:AE;abuja:NG;accra:GH;acton:GB;adamstown:PN;adana:TR;addis ababa:ET;adelaide:AU;aden:YE;affi:IT;agra:IN;ahmedabad:IN;ajman:AE;
al ahmadi:KW;al ain city:AE;al muharraq:BH;albany:US;albuquerque:US;aleppo:SY;alexandria:EG;algiers:DZ;alicante:ES;almaty:KZ;almere stad:NL;alofi:NU;alpharetta:US;alphaville:BR;amadora:PT;
ambedkar nagar:IN;amman:JO;amsterdam:NL;anaheim:US;anchorage:US;andenes:NO;anderlecht:BE;andijon:UZ;andorra la vella:AD;ankara:TR;antananarivo:MG;antegnate:IT;antofagasta:CL;antwerp:BE;apia:WS;
ar rayyan:QA;arcachon:FR;ardmore:US;arequipa:PE;arhus:DK;arlington:US;ashgabat:TM;asmara:ER;astana:KZ;asuncion:PY;athens:GR;atherton:US;atlanta:US;auburn:US;auckland:NZ;aurangabad:IN;aurora:US;
austin:US;avarua:CK;baden:DE;baghdad:IQ;baie mahault:GP;bakersfield:US;bakshi ka talab:IN;baku:AZ;balbala:DJ;baltimore:US;bamako:ML;banaskantha:IN;banda:IN;bandar seri begawan:BN;bandariba:CW;
bandung:ID;bang khae:TH;bangkok:TH;bangui:CF;banja luka:BA;barabanki:IN;baranzate:IT;barberino di mugello:IT;barcelona:ES;bari:IT;barleben:DE;barranquilla:CO;basel:CH;basseterre:KN;bata:GQ;
battersea:GB;batumi:GE;bay area:US;bayamon:PR;bayonne:US;bedok new town:SG;beijing:CN;beirut:LB;bekasi:ID;belem:BR;belen:US;belfast:GB;belgrade:RS;belize city:BZ;bellevue:US;belo horizonte:BR;
bengaluru:IN;benghazi:LY;bergen:NO;berlin:DE;bermondsey:GB;bern:CH;bethesda:US;bharatpur:NP;bhopal:IN;bilaspur:IN;bimbo:CF;birbhum:IN;birkirkara:MT;birmingham:GB;bishkek:KG;bissau:GW;bjuv:SE;
blantyre:MW;bleiswijk:NL;bloomington:US;bnei brak:IL;bobo dioulasso:BF;bogota:CO;bologna:IT;borama:SO;bordeaux:FR;boston:US;boston area:US;boulder:US;bradford:GB;braga:PT;brampton:CA;brandon:US;
brasilia:BR;brasov:RO;bratislava:SK;brazzaville:CG;breda:NL;breitnau:DE;bremen:DE;bridgeport:US;bridgetown:BB;brighton beach:US;brikama:GM;brisbane:AU;bristol:GB;brno:CZ;brooklyn:US;brussels:BE;
bucharest:RO;budapest:HU;budta:PH;buenos aires:AR;buffalo:US;bujumbura:BI;bulandshahar:IN;bulawayo:ZW;buldhana:IN;burbank:US;burlingame:US;burlington:US;bursa:TR;busan:KR;cairo:EG;calgary:CA;cali:CO;
callao:PE;calliaqua:VC;caloocan:PH;camayenne:GN;campbell:US;campo grande:BR;can tho:VN;canandaigua:US;canberra:AU;canso:CA;cape town:ZA;caracas:VE;carbondale:US;cardiff:GB;carmel:US;carrefour:HT;
cartagena:CO;cary:US;casablanca:MA;cascavel:BR;castries:LC;catania:IT;cayenne:GF;central coast:AU;chaguanas:TT;champaran:IN;chandabali:IN;charleroi:BE;charlotte:US;charlotte amalie:VI;chattisgarh:IN;
chattogram:BD;chengdu:CN;chennai:IN;chicago:US;chiclayo:PE;chisinau:MD;chon buri:TH;chongqing:CN;christchurch:NZ;cincinnati:US;city of london:GB;ciudad del este:PY;ciudad juarez:MX;cleveland:US;
cluj napoca:RO;cmx:MX;cobb county:US;cockburn town:TC;coimbatore:IN;coimbra:PT;colombo:LK;colorado springs:US;columbia:US;columbus:US;conakry:GN;coney island:US;constanta:RO;copenhagen:DK;cordoba:AR;
cork:IE;corpus christi:US;cotonou:BJ;covington:US;crolles:FR;cucuta:CO;culver city:US;cupertino:US;curitiba:BR;curno:IT;da nang:VN;daegu:KR;daejeon:KR;dakar:SN;dakhla:EH;dakshina kannada:IN;
dalap uliga dorrit:MH;dallas:US;dallas fort worth:US;daly city:US;damascus:SY;dammam:SA;dar es salaam:TZ;darwin:AU;daugavpils:LV;davao:PH;debrecen:HU;dededo village:GU;deedwana kuchaman:IN;
dehiwala mount lavinia:LK;delhi:IN;delhi ncr:IN;den dolder:NL;denver:US;deoli:IN;depok:ID;derabassi:IN;detroit:US;dhaka:BD;dharamapuri:IN;dharwad:IN;dili:TL;diyarbakır:TR;djibouti:DJ;dnipro:UA;doha:QA;
donetsk:UA;dongguan:CN;dortmund:DE;douala:CM;douglas:IM;dr b r ambedkar konaseema:IN;drammen:NO;dresden:DE;dubai:AE;dublin:IE;durban:ZA;durham:US;durres:AL;dushanbe:TJ;dusseldorf:DE;east bay area:US;
ecatepec de morelos:MX;edinburgh:GB;edmonton:CA;eindhoven:NL;el paso:US;el segundo:US;eldoret:KE;erdenet:MN;esbjerg:DK;esch sur alzette:LU;espoo:FI;essen:DE;evanston:US;faaa:PF;faisalabad:PK;
faridabad:IN;fatehpur:IN;fishkill:US;florence:IT;flying fish cove:CX;fort de france:MQ;fort worth:US;fortaleza:BR;francistown:BW;frankfurt a m:DE;frankfurt am main:DE;frederiksberg:DK;freetown:SL;
freiburg kappel:DE;fremont:US;fresno:US;frisco:US;fukuoka:JP;funafuti:TV;gaborone:BW;gabu:GW;galway:IE;ganze schweiz:CH;garden city:US;gaya:IN;gaza:PS;gaziantep:TR;gazipur:BD;gbarnga:LR;gdansk:PL;
geelong:AU;geffen:NL;geneva:CH;genoa:IT;gent:BE;george town:KY;georgetown:GY;gibraltar:GI;gisenyi:RW;gitega:BI;giza:EG;glasgow:GB;glendale:US;goiania:BR;gold coast:AU;gopalganj:IN;gopalpur:IN;
gothenburg:SE;gqeberha:ZA;grassobbio:IT;graz:AT;greater boston:US;greater toronto area:CA;greensboro:US;groningen:NL;gros islet:LC;grytviken:GS;guadalajara:MX;guangzhou:CN;guatemala city:GT;
guayaquil:EC;gujranwala:PK;gustavia:BL;gwangju:KR;gyor:HU;gyumri:AM;haaften:NL;hackney:GB;haifa:IL;haiphong:VN;halifax:CA;halle:DE;hamburg:DE;hamhung:KP;hamilton:BM;hangzhou:CN;hanoi:VN;
happy valley:US;harare:ZW;harbin:CN;harvard square:US;havana:CU;hawalli:KW;hayward:US;helsinki:FI;henderson:US;herat:AF;higashi hiroshima:JP;hilversum:NL;himachal padesh:IN;hiroshima:JP;
ho chi minh city:VN;hoboken:US;homyel:BY;hong kong:HK;honiara:SB;honolulu:US;hopewell junction:US;houston:US;houten:NL;hudson:US;hue:VN;hunterdon:US;huntsville:US;hyderabad:IN;iasi:RO;ibadan:NG;
incheon:KR;indianapolis:US;indore:IN;innsbruck:AT;ipoh:MY;irvine:US;irving:US;isfara:TJ;istanbul:TR;izmir:TR;iztapalapa:MX;jacksonville:US;jaffna:LK;jaipur:IN;jakarta:ID;jamestown:SH;jammu kashmir:IN;
jeddah:SA;jersey city:US;jerusalem:IL;jijiga:ET;jodhpur:IN;johannesburg:ZA;johor bahru:MY;juba:SS;jungadh:IN;kabul:AF;kachchh:IN;kaduna:NG;kakamega:KE;kallakurichi:IN;kampala:UG;kampung baru subang:MY;
kamrup:IN;kano:NG;kanpur:IN;kansas city:US;karachi:PK;karanataka:IN;kathmandu:NP;kaunas:LT;kawasaki:JP;kayseri:TR;kenema:SL;keren:ER;khan yunis:PS;kharkiv:UA;khartoum:SD;khulna:BD;kigali:RW;
king abdullah economic city:SA;kingston:JM;kingstown:VC;kinshasa:CD;kirkland:US;kitchener waterloo:CA;kitwe:ZM;klagenfurt am worthersee:AT;kobe:JP;kochi:IN;kodagu:IN;kolar:IN;kolkata:IN;koln:DE;
kopavogur:IS;kosice:SK;kota:IN;kottayam:IN;koungou:YT;krakow:PL;kralendijk:BQ;kristiansand:NO;kuala lumpur:MY;kumanovo:MK;kumasi:GH;kurukshetra:IN;kyiv:UA;kyoto:JP;la paz:BO;laayoune:EH;lacanau:FR;
lae:PG;lagos:NG;lahore:PK;landquart:CH;larisa:GR;las palmas de gran canaria:ES;las vegas:US;lausanne:CH;le bourget du lac:FR;le lamentin:MQ;lecce cavallino:IT;leeds:GB;leicester:GB;leiria:PT;
lelydorp:SR;lelystad:NL;leon:MX;leon de los aldama:MX;les abymes:GP;les escaldes:AD;levittown:US;lewes:US;lexington:US;lexington fayette:US;liberec:CZ;libreville:GA;liege:BE;lille:FR;lilongwe:MW;
lima:PE;limassol:CY;limerick:IE;limon:CR;lincoln:US;linden:GY;linkoping:SE;linz:AT;lisbon:PT;lisses:FR;livermore:US;liverpool:GB;ljubljana:SI;łodz:PL;logan city:AU;lome:TG;lonato del garda:IT;
london:GB;long beach:US;longyearbyen:SJ;los altos:US;los angeles:US;los angeles metropolitan area:US;los gatos:US;louisville:US;luanda:AO;lubumbashi:CD;lucaya:BS;lucknow:IN;ludhiana:IN;lusaka:ZM;
luxembourg:LU;lviv:UA;lyon:FR;macau:MO;madinah:SA;madison:US;madrid:ES;madurai:IN;mahabubabad:IN;maharagama:LK;maipu:CL;majuro:MH;makkah:SA;malabo:GQ;malaga:ES;male:MV;maliana:TL;malingao:PH;malmo:SE;
mamoudzou:YT;managua:NI;manama:BH;manaus:BR;manchester:GB;mandalay:MM;manhattan:US;manila:PH;manukau city:NZ;manzini:SZ;maputo:MZ;maputsoe:LS;mar del plata:AR;maracaibo:VE;maradi:NE;maribor:SI;
mariehamn:AX;marietta:US;marigot:MF;marne la vallee:FR;maroochydore:AU;marseille:FR;maseru:LS;mashhad:IR;mata utu:WF;matola:MZ;matoury:GF;mau:IN;mbabane:SZ;mclean:US;meads:US;medan:ID;
medchal malkajgiri:IN;medellin:CO;media:US;melbourne:AU;memphis:US;menlo park:US;merida:MX;mesa:US;metro manila:PH;mexico city:MX;mhesana:IN;miami:US;milan:IT;milpitas:US;milwaukee:US;mindelo:CV;
minneapolis:US;minsk:BY;mirzapur:IN;miskolc:HU;mississauga:CA;mogadishu:SO;mombasa:KE;mon repos:TT;monaco:MC;monrovia:LR;mont dore:NC;montevideo:UY;montpellier:FR;montreal:CA;moroni:KM;moscow:RU;
mosul:IQ;moundou:TD;mountain view:US;moutsamoudou:KM;mt laurel:US;mueang nonthaburi:TH;mulenvos:AO;mumbai:IN;munich:DE;munster:DE;murcia:ES;muscat:OM;mwanza:TZ;n djamena:TD;nagoya:JP;nagpur:IN;
nairobi:KE;najafgarh:IN;nakuru:KE;nalanda:IN;nansana:UG;nantes:FR;nantong:CN;napa:US;naperville:US;naples:IT;nashik:IN;nashville:US;nasinu:FJ;nassau:BS;navi mumbai:IN;new orleans:US;new taipei city:TW;
new york city:US;new york city metro:US;new york city metropolitan area:US;new york metropolitan area:US;newark:US;newburgh:US;newcastle:GB;newmarket:CA;ngerulmud:PW;nghe an:VN;niamey:NE;nice:FR;
nicosia:CY;nijmegen:NL;niksic:ME;nis:RS;noord:AW;nouadhibou:MR;nouakchott:MR;noumea:NC;novato:US;nuapada:IN;nuku alofa:TO;nuremberg:DE;nuuk:GL;nyc:US;oakland:US;oberaargau:CH;odense:DK;odesa:UA;
oklahoma city:US;olomouc:CZ;olympia:US;omaha:US;omdurman:SD;oran:DZ;oranjestad:AW;orebro:SE;orio al serio:IT;orissa:IN;orlando:US;orleans:FR;osaka:JP;osh:KG;oslo:NO;ostrava:CZ;osun:NG;ottawa:CA;
ouagadougou:BF;oulu:FI;oxford:GB;oyo:NG;pago pago:AS;palembang:ID;palermo:IT;pali:IN;palikir:FM;palma:ES;palnadu:IN;palo alto:US;panama city:PA;papeete:PF;paramaribo:SR;paris:FR;paris 15 vaugirard:FR;
parsdorf:DE;parvathipuram manyam:IN;pasadena:US;patan:NP;patna:IN;patra:GR;pecs:HU;peristeri:GR;perth:AU;peschiera borromeo:IT;peshawar:PK;petah tiqva:IL;petaling jaya:MY;petaluma:US;pfaffenweiler:DE;
philadelphia:US;philipsburg:SX;phnom penh:KH;phoenix:US;phra pradaeng:TH;phuntsholing:BT;pikine:SN;pilsen:CZ;pimpri chinchwad:IN;piraeus:GR;pittsburgh:US;piura:PE;plainview:US;plano:US;pleasanton:US;
plovdiv:BG;plymouth:MS;podgorica:ME;pointe noire:CG;pokhara:NP;pontevedra:ES;poortugaal:NL;port au prince:HT;port aux francais:TF;port gentil:GA;port harcourt:NG;port louis:MU;port moresby:PG;
port said:EG;port vila:VU;portland:US;porto:PT;poznan:PL;prague:CZ;praia:CV;pretoria:ZA;princeton:US;pristina:XK;prizren:XK;providenciales:TC;provincia di bergamo:IT;provincia di napoli:IT;puebla:MX;
puente alto:CL;pune:IN;pyongyang:KP;quebec:CA;queens:US;quezon city:PH;quito:EC;rabat:MA;raigad:IN;raipur:IN;rajanna sircilla:IN;rajgarh:IN;rajkot:IN;rajshahi:BD;raleigh:US;rangareddy:IN;rangpur:BD;
ras al khaimah:AE;rasapudipalem:IN;rawalpindi:PK;recife:BR;redmond:US;redwood city:US;region bern:CH;region zurich:CH;reston:US;reykjavik:IS;richardson:US;richmond:US;riga:LV;rio de janeiro:BR;
rishon letsiyyon:IL;riverside:US;riyadh:SA;road town:VG;rochester:US;rockville:US;rodengo saiano:IT;roma sud:IT;rome:IT;roncadelle:IT;rosario:AR;roseau:DM;rotterdam:NL;ruiru:KE;rundu:NA;sacramento:US;
saint croix:VI;saint denis:RE;saint george s:GD;saint helier:JE;saint john s:AG;saint julian s:MT;saint louis:US;saint paul:RE;saint peter port:GG;saint petersburg:RU;saint pierre:PM;saipan:MP;
saitama:JP;sale:MA;salem:IN;salta:AR;salto:UY;salvador:BR;salzburg:AT;samut prakan:TH;san antonio:US;san bruno:US;san diego:US;san francisco:US;san francisco bay area:US;san ignacio:BZ;san jose:CR;
san juan:PR;san marino:SM;san mateo:US;san miguel de tucuman:AR;san miguelito:PA;san pawl il baħar:MT;san pedro sula:HN;san rafael:US;san ramon:US;san salvador:SV;sanaa:YE;sanfrancisco:US;sanganer:IN;
sangareddy:IN;santa ana:US;santa barbara:US;santa clara:US;santa cruz:US;santa cruz de la sierra:BO;santa monica:US;santa rosa:US;santiago:CL;santiago de cuba:CU;santiago de los caballeros:DO;
santiago de queretaro:MX;santo domingo:DO;sao paulo:BR;sao tome:ST;sapporo:JP;sarajevo:BA;saran:IN;saratoga:US;savannakhet:LA;savignano sul rubicone:IT;scarborough:GB;schaumburg:US;schiphol:NL;
scottsdale:US;seattle:US;seeb:OM;semiliguda:IN;sendai:JP;sengkang new town:SG;sengkurong:BN;seoul:KR;serekunda:GM;sevilla:ES;sf:US;sf bay area:US;sfax:TN;sha tin:HK;shah alam:MY;shanghai:CN;sharjah:AE;
sheepshead bay:US;sheffield:GB;shenzhen:CN;shimala:IN;shravasti:IN;shubra al khaymah:EG;sikasso:ML;silicon valley:US;sindhudurg:IN;singapore:SG;skopje:MK;søborg:DK;soesterberg:NL;sofia:BG;sokode:TG;
somerset:US;somerville:US;sonoma:US;south san francisco:US;southern california:US;soweto:ZA;soyapango:SV;spanish town:JM;split:HR;spokane:US;srinagar:IN;st charles:US;st louis:US;stamford:US;
stanley:FK;staten island:US;stavanger:NO;stezzano:IT;stockholm:SE;stockton:US;strasbourg:FR;stratford:GB;stuttgart:DE;subang jaya:MY;suez:EG;sultanah:SA;sultanpur:IN;sumgayit:AZ;sunnyvale:US;
sunshine coast:AU;surabaya:ID;surat:IN;surrey:CA;suva:FJ;suwon:KR;swansea:GB;sydney:AU;syracuse:US;szeged:HU;tacoma:US;taguig:PH;taguig city:PH;taipa:MO;taipei:TW;takeo:KH;tallaght:IE;tallinn:EE;
tamilnadu:IN;tampa:US;tampere:FI;tandai:SB;tangerang:ID;tarawa:KI;tartu:EE;tashkent:UZ;tauranga:NZ;tbilisi:GE;tegucigalpa:HN;tehran:IR;tel aviv:IL;telegana:IN;tempe:US;terfens:AT;thane:IN;the bronx:US;
the hague:NL;the valley:AI;thessaloniki:GR;thimphu:BT;tianjin:CN;tijuana:MX;tilburg:NL;timisoara:RO;tirana:AL;tiraspol:MD;tirunelveli:IN;tirupathur:IN;toamasina:MG;tokyo:JP;toronto:CA;
torreano di martignacco:IT;torshavn:FO;toulouse:FR;trento:IT;tripoli:LB;trondheim:NO;trujillo:PE;tucson:US;tuen mun:HK;tulsa:US;tunis:TN;turin:IT;turkmenabat:TM;turku:FI;udaipur:IN;ugchelen:NL;
ulaanbaatar:MN;ulan bator:MN;ulsan:KR;ulu bedok:SG;uppsala:SE;utrecht:NL;uttrakhand:IN;uxbridge:GB;vacoas:MU;vadodara:IN;vaduz:LI;vaishali:IN;valencia:ES;valletta:MT;valmontone:IT;valparaiso:CL;
vancouver:CA;vantaa:FI;vatican city:VA;venice:IT;victoria:HK;vienna:AT;vientiane:LA;vignate:IT;vijayapura:IN;vijaywada:IN;villa nueva:GT;vilnius:LT;vina del mar:CL;virginia beach:US;wakefield:US;
walnut creek:US;waltham:US;warsaw:PL;washington:US;washington dc:US;washington dc baltimore area:US;waterford:IE;waterloo:CA;weinfelden:CH;wellington:NZ;west bay:KY;west chester:US;west island:CC;
west tripura:IN;westlake:US;wichita:US;willemstad:CW;willow glen:US;winchester:US;windhoek:NA;windsor:CA;winejok:SS;winnipeg:CA;winterthur:CH;woodbridge:US;woodside:US;wrocław:PL;wuhan:CN;wuxi:CN;
xi an:CN;yangon:MM;yaounde:CM;yaren:NR;yerevan:AM;yigo village:GU;yokkaichi:JP;yokohama:JP;zagreb:HR;zamboanga:PH;zaragoza:ES;zarqa:JO;zell im wiesental:DE;zhuhai:CN;zoersel:BE;zuid holland:NL;
zurich:CH;zurich oberland:CH
`;

const CITY_BY_NAME = new Map<string, string>();
for (const row of CITY_ROWS.split(";").map(value => value.trim()).filter(Boolean)) {
  const [name, code] = row.split(":");
  if (name && code) CITY_BY_NAME.set(name, code);
}

/** The English name of a resolved country code, for applicantLocationRequirements. */
export function countryName(code: string): string | null {
  return COUNTRY_NAME_BY_CODE.get(code) ?? null;
}

/** A two-letter code that is also a state or province code ("CA" in "Los Angeles, CA") is the region
 * when it follows a locality part; alone or first it is the country (D-871). */
function countryCodeFor(folded: string, index: number, total: number): string | null {
  const code = COUNTRY_CODE_BY_NAME.get(folded);
  if (!code) return null;
  if (index > 0 && total > 1 && REGION_BY_CODE.has(folded.toUpperCase())) return null;
  return code;
}

function regionFor(folded: string, cityCountry: string | null): Region | null {
  const named = REGION_BY_NAME.get(folded);
  if (named) return named;
  const code = folded.toUpperCase();
  const candidates = REGION_BY_CODE.get(code);
  if (!candidates || candidates.length === 0) return null;
  const country = COUNTRY_CODE_BY_NAME.get(folded);
  const all: readonly RegionCandidate[] = country && !candidates.some(candidate => candidate.country === country)
    ? [...candidates, { code: null, country }]
    : candidates;
  const match = cityCountry ? all.find(candidate => candidate.country === cityCountry) : undefined;
  const chosen = match ?? all[0];
  return { code: chosen.code, country: chosen.country };
}

type Part =
  | { readonly kind: "remote"; readonly raw: string }
  | { readonly kind: "country"; readonly raw: string; readonly country: string }
  | { readonly kind: "city"; readonly raw: string; readonly country: string }
  | { readonly kind: "region"; readonly raw: string; readonly region: Region }
  | { readonly kind: "other"; readonly raw: string };

function classify(raw: string, index: number, total: number): Part {
  const folded = foldLocation(raw);
  if (!folded || isPlaceholderLocation(raw) || folded === "remote") return { kind: "remote", raw };
  const country = countryCodeFor(folded, index, total);
  if (country) return { kind: "country", raw, country };
  const city = CITY_BY_NAME.get(folded);
  if (city) return { kind: "city", raw, country: city };
  return { kind: "other", raw };
}

/**
 * A label whose last part is a two-letter code that is BOTH a country and a region code ("Bengaluru, IN", "Toronto, CA")
 * was read as the region and the country was lost, so the address fell to null and the page published no country at all.
 * The label states a country, so it resolves as one - unless a city in the same label pins the code to another country
 * ("Austin, IN" is Indiana, not India), which is the one case where the region reading is the only honest one.
 * Nothing else is guessed: a code that is not a country stays a region, and a label with no country still returns null.
 */
function resolveStatedCountryCode(parts: readonly Part[]): Part[] {
  if (parts.length < 2) return [...parts];
  const last = parts[parts.length - 1]!;
  if (last.kind !== "other") return [...parts];
  const code = COUNTRY_CODE_BY_NAME.get(foldLocation(last.raw));
  if (!code) return [...parts];
  const cityCountry = parts.find(part => part.kind === "city")?.country ?? null;
  if (cityCountry !== null && cityCountry !== code) return [...parts];
  return [...parts.slice(0, -1), { kind: "country", raw: last.raw, country: code }];
}

/**
 * SEO-job-posting-country-in-label: a board can state the country inside one comma part instead of as its own part.
 * Two shapes carry it - "Country - City" (and the reverse, "City - Country"), and Workday's "code-Country: address"
 * prefix. Each is read only when the token that would be the country is in the tables, so a hyphenated label whose
 * halves are not countries still resolves nothing (D-871), and the rest of the part is kept as the board wrote it.
 */
function statedCountryInPart(raw: string): { country: string; rest: string | null } | null {
  const colon = raw.indexOf(": ");
  if (colon > 0) {
    const head = raw.slice(0, colon).trim();
    const token = head.slice(head.lastIndexOf("-") + 1).trim();
    const code = COUNTRY_CODE_BY_NAME.get(foldLocation(token));
    if (code) return { country: code, rest: raw.slice(colon + 2).trim() || null };
  }
  const halves = raw.split(" - ").map(half => half.trim()).filter(Boolean);
  if (halves.length === 2) {
    const [first, second] = halves as [string, string];
    const firstCode = COUNTRY_CODE_BY_NAME.get(foldLocation(first)) ?? null;
    const secondCode = COUNTRY_CODE_BY_NAME.get(foldLocation(second)) ?? null;
    if (firstCode && !secondCode) return { country: firstCode, rest: second };
    if (secondCode && !firstCode) return { country: secondCode, rest: first };
    if (firstCode && secondCode) return { country: firstCode, rest: second };
  }
  return null;
}

function withRegions(parts: readonly Part[]): Part[] {
  const cityCountry = parts.find(part => part.kind === "city")?.country ?? null;
  return parts.map(part => {
    if (part.kind !== "other") return part;
    const region = regionFor(foldLocation(part.raw), cityCountry);
    return region ? { kind: "region", raw: part.raw, region } : part;
  });
}

/**
 * One jobLocation label as a schema.org PostalAddress, or null when no country resolves (D-871).
 * The country part becomes addressCountry (ISO code), a state or province code becomes addressRegion,
 * and the first remaining part becomes addressLocality. "Remote" and placeholder words are never a
 * locality; a label with no resolvable country returns null rather than guessing.
 */
export function postalAddress(place: string): PostalAddress | null {
  const raw = place.trim();
  if (!raw) return null;
  const segments = raw.split(",").map(part => part.trim()).filter(Boolean).flatMap(part => {
    const stated = statedCountryInPart(part);
    if (!stated) return [part];
    const name = countryName(stated.country) ?? stated.country;
    return stated.rest ? [name, stated.rest] : [name];
  });
  const classified = segments.map((part, index, list) => classify(part, index, list.length));
  const parts = withRegions(resolveStatedCountryCode(classified));
  const countryPart = parts.find(part => part.kind === "country");
  const cityPart = parts.find(part => part.kind === "city");
  const regionPart = parts.find(part => part.kind === "region");
  const country = countryPart?.country ?? regionPart?.region.country ?? cityPart?.country ?? null;
  if (!country) return null;
  const regionCode = regionPart && regionPart.region.country === country ? regionPart.region.code : null;
  const locality = parts.find(part => part.kind !== "country" && part.kind !== "region" && part.kind !== "remote")?.raw ?? null;
  return {
    "@type": "PostalAddress",
    ...(locality ? { addressLocality: locality } : {}),
    ...(regionCode ? { addressRegion: regionCode } : {}),
    addressCountry: country,
  };
}

/** Every resolvable address for a posting's labels, in order, without duplicates. */
export function postalAddresses(places: readonly string[]): PostalAddress[] {
  const seen = new Set<string>();
  const addresses: PostalAddress[] = [];
  for (const place of places) {
    const address = postalAddress(place);
    if (!address) continue;
    const key = JSON.stringify(address);
    if (seen.has(key)) continue;
    seen.add(key);
    addresses.push(address);
  }
  return addresses;
}
