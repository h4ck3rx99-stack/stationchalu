import { wordSet } from "./normalise";

/**
 * Words used to match hazards in partner reports, in English, Hinglish and
 * Hindi. Whole words only. All lists are our own assumptions and need safety
 * review before real use.
 *
 * KNOWN LIMIT: a word list will always miss some phrasings. A "none" from
 * classifyReport means "no known hazard word", never "no hazard". Sensor
 * readings and the partner's own hazard button must not depend on it.
 */

export const SMOKE = wordSet(
  "smoke smokes smoking smoky smokey smok smoks smke smk fume fumes",
  "dhua dhuan dhuaan dhuva dhuvan dhuwa dhuwan dhuna dhunwa dhunva dhuen dhuein dhuye dhoan dhuo dhuon",
  "धुआं धुआ धुंआ धुवां धुवा धुंवा धूआं धुएं धुए धुओं धुऐं स्मोक",
);
export const STEAM = wordSet("steam vapour vapor bhap bhaap भाप");

export const SPARK = wordSet(
  "spark sparks sparking sparked arcing chingari chingaari chingariya chingariyan chingaria chinagari chingare",
  "चिंगारी चिंगारियां चिंगारिया चिंगारियों चिनगारी चिन्गारी चिनगारियां स्पार्क स्पार्किंग",
);

export const FIRE = wordSet(
  "fire fires flaming alight ignite ignited igniting inferno ember embers angar angaar angare angaare shola shole jwala flame flames aag aagh lapat lapte lapten ablaze blaze",
  "आग लपट लपटें लपटे फायर अंगार अंगारे अंगारा शोला शोले ज्वाला",
);
export const SMOULDER = wordSet(
  "smoulder smoulders smouldering smouldered smolder smolders smoldering smoldered",
  "sulag sulga sulgi sulge sulagna sulagne sulagta sulagti sulagte dahak dehak dahakta bhadak bhadki",
  "सुलग सुलगा सुलगी सुलगे सुलगना सुलगने सुलगता सुलगती सुलगते दहक दहकता भड़क भड़की",
);
export const BLAST = wordSet(
  "blast blasted explode exploded explodes exploding explosion dhamaka dhamaaka visfot",
  "धमाका विस्फोट ब्लास्ट",
);
export const BURST = wordSet("phat phati phata fat fati fata burst फट फटी फटा");

export const SMELL = wordSet(
  "smell smells smelling smelly smelled smelt odour odor stink stinks stinking",
  "badbu badboo badbo gandh boo mahak बदबू बदबु गंध बू महक स्मेल",
);
export const CHEMICAL = wordSet(
  "chemical chemicals plastic rubber gas toxic acidic acid sulphur",
  "केमिकल प्लास्टिक रबर गैस",
);

export const BURN_EN = wordSet("burn burns burning burnt burned burnin charred scorched singed बर्निंग");
export const BURN_HI = wordSet(
  "jal jala jali jale jalna jalne jalta jalti jalte jalkar jalke jalgaya jalgayi jalgai jhulas",
  "जल जला जली जले जलना जलने जलता जलती जलते जलकर जलके झुलस",
);
/** Things that are said to "burn" in Hindi when they are simply lit. */
export const LAMP = wordSet(
  "batti bati battiya battiyan light lights lite bulb led lamp indicator screen display",
  "बत्ती बत्तियां बत्तिया लाइट लाईट बल्ब एलईडी स्क्रीन डिस्प्ले",
);

export const SWELL = wordSet(
  "swell swells swelling swelled swollen swolen swoll swoln swollan bulge bulges bulging bulged",
  "phulav phoolav ubhar ubhra ubhri distended फुलाव उभर उभरा उभरी puffed puffy puffing bloated bloating ballooned ballooning inflated",
  "sujan soojan suj sooj suji sooji phoola phooli phoole phula phuli phule fula fuli phulna phoolna phulne",
  "phoolgayi phulgayi सूजन सूज सूजी सूजा फूली फूला फूले फूलना फूलने फुली फुला फुले स्वेल",
);
/** Said of a battery these mean swelling; said of anything else, usually nothing. */
export const BALLOON = wordSet("balloon baloon ballon gubbara gubbare gubara ghubbara gubbaare गुब्बारा गुब्बारे गुबारा गुबारे");
export const LIKE = wordSet("like jaisa jaisi jaise ban जैसा जैसी जैसे बन");
export const MISSHAPEN = wordSet("deformed misshapen warped bloat expanded expanding expand thicker fatter mota moti मोटा मोटी");
export const SHAPE = wordSet("size shape akar aakar आकार साइज शेप");
export const SHAPE_CHANGES = wordSet(
  "changed bigger larger grown increased badh badha badhi badal badla bigad bigda bigdi bad बढ़ बढ़ा बदल बदला बिगड़ बिगड़ा",
);
/** Also "flower", so these need a verb or a battery beside them. */
export const FLOWER_OR_SWELL = wordSet("phool phul fool फूल");
export const SWELL_VERB = wordSet(
  "gaya gayi gaye gya gyi gai gayee raha rahi rahe rha rhi kar ke chuka chuki jati jata",
  "गया गई गयी गए रहा रही रहे कर के चुका चुकी जाती जाता",
);

/** Harmless words alone ("liquid soap"), so they need a unit or a flow beside them. */
export const LIQUID = wordSet("liquid liquids fluid fluids taral drav rasayan लिक्विड तरल द्रव रसायन");
export const LEAK = wordSet(
  "leak leaks leaking leaked leakage leeking lick lik liking drip drips dripping dripped oozing ooze",
  "seep seeps seeping seeped oozes oozed trickle trickling trickles dribbling spewing electrolyte acid tezab tezaab tapak tapakna tapakta tapakti tapka tapki risav risaav ris",
  "लीक लिक लीकेज लिकेज टपक टपकना टपकता टपकती टपका टपकी रिस रिसाव रिसता तेजाब एसिड",
);

/** Gas escaping from a cell. */
export const HISS = wordSet(
  "hiss hisses hissing hissed venting vented fizz fizzing fizzes sizzle sizzling sizzles phuphkar phunkar",
  "फुफकार फुंकार हिसिंग",
);
export const CRACK = wordSet(
  "crack cracks cracked cracking split ruptured rupture darar darare daraar chatak chatka chatki दरार दरारें चटक चटका चटकी",
);
export const CASING = wordSet("casing case cover body shell seal केसिंग कवर बॉडी");
export const SCREEN = wordSet("screen display glass phone mobile स्क्रीन डिस्प्ले मोबाइल");
export const CRACKLE = wordSet("crackle crackles crackling crackled charcharahat tadtad chitchit चरचराहट तड़तड़ चिटचिट");
export const POP = wordSet("pop pops popping popped");
export const FLASH = wordSet("flash flashes flashed chamak चमक");
export const SOCKET = wordSet("socket plug connector wire wires cable outlet pin taar सॉकेट प्लग कनेक्टर तार");
export const COMES_OUT = wordSet("nikal nikla nikli beh bah bahar out coming flowing निकल निकला निकली बह बाहर");
export const WATER = wordSet("water watr paani pani panee पानी वाटर");
export const WET = wordSet(
  "wet geela geeli geele gila gili gile bheeg bheega bheegi bhig bhiga bhigi flood flooded flooding waterlogged",
  "गीला गीली गीले भीग भीगा भीगी",
);
export const RAIN = wordSet("rain raining rainwater baarish barish बारिश");
/** Water named as a place or a drink, not as something reaching the station. */
export const WATER_ELSEWHERE = wordSet(
  "tank tanki tanker plant park pump cooler bottle botal bill drinking drink peene pine pina shop dukan",
  "टंकी टैंक टैंकर बोतल पीने पीना कूलर दुकान",
);
export const WATER_MOVES = wordSet(
  "beh bah behta bahta bhar bhara bhari gir gira giri ghus ghusa ghusi chala tapak dal dala pada tha",
  "in inside into on under around near entered entering spilled spilt spill fell falling dropped flowing flow coming",
  "andar me mein mai pe par paas neeche niche aa aaya aa gaya",
  "बह बहता बहना भर भरा गिर गिरा घुस घुसा चला डाल पड़ा अंदर में पर पे पास नीचे आ",
);

export const HOT = wordSet(
  "hot hotter hottest heat heating heated garam garm गरम गर्म हीट हॉट हीटिंग तप",
);
export const VERY_HOT = wordSet(
  "overheat overheats overheating overheated boiling melting melt melted pighal pighla pighli",
  "ओवरहीट ओवरहीटिंग पिघल पिघला पिघली उबल",
);
export const WARM = wordSet("warm warmer warmth lukewarm gunguna gunguni गुनगुना गुनगुनी");
/** Mostly said of the weather, so these count only beside a device. */
export const HEAT_OR_WEATHER = wordSet("garmi garmahat गर्मी गरमी गर्माहट");
export const HEAT_ELSEWHERE = wordSet(
  "weather mausam day today sun dhoop dhup chai tea coffee khana food summer season swap spot",
  "मौसम धूप चाय खाना आज दिन",
);
export const TEMPERATURE = wordSet("temperature temp tapman taapman तापमान टेंपरेचर टेम्परेचर");
export const HIGH = wordSet(
  "high higher above over rising zyada jyada badh bad badha badhta ज्यादा बढ़ बढ़ा बढ़ता हाई",
);
export const VERY = wordSet(
  "very too extremely really so bahut bohot bohat bahot boht kaafi kafi zyada jyada itna itni burning",
  "बहुत काफी ज्यादा इतना इतनी",
);
export const SLIGHTLY = wordSet(
  "bit slightly little slight somewhat mildly thoda thodi thode halka halki",
  "थोड़ा थोड़ी थोड़े हल्का हल्की जरा",
);

export const SHOCK = wordSet(
  "zap zapped zapping zaps jolt jolts jolted electrified jhtka jhtke jatka jatke jhataka jhatak jhunjhuni shok shock shocks electrocuted electrocution jhatka jhatke jhatkaa jhataka tingle tingling jhanjhanahat",
  "झटका झटके शॉक शाक झुनझुनी झनझनाहट",
);
export const SHOCKED = wordSet("shocked");
export const CURRENT = wordSet("currnt currrent kurrent karrent curant current currant karant karent curent bijli करंट करेंट करन्ट बिजली");
export const STRIKES = wordSet(
  "lag laga lga lgi lgta lagi lagta lagti lagte lagna lagne lage maar mar mara maara marta maarta marti",
  "लग लगा लगी लगता लगती लगते लगना लगने मार मारा मारता मारती",
);
/** "current chhod raha hai"; these need "raha" after them. */
export const DISCHARGES = wordSet("daud chhod chhor दौड़ छोड़");
export const ONGOING = wordSet("raha rahi rahe rha rhi रहा रही रहे");
export const BILL = wordSet("bill meter kitna kitni unit बिल मीटर कितना");
export const TOUCH = wordSet(
  "touch touching touched chhune chune chhune choone chhute chhuo body metal haath hath",
  "छूने छूते छुने बॉडी हाथ टच",
);
export const FLOWS = wordSet("aa aata aati aaya aayi aana lag lagta feel felt आ आता आती आया");

export const BATTERY = wordSet("battery batteries batery battry batry baitri baitery bettery बैटरी बैट्री बेटरी बैटरियां");
export const CHARGER = wordSet("charger chargers charjer chargar charjar adapter adaptor चार्जर चारजर एडाप्टर");
/** "charging unit" is a charger; "charging" alone is not. */
export const CHARGING = wordSet("charging चार्जिंग");
export const CHARGING_UNIT = wordSet("unit point machine box port यूनिट पॉइंट मशीन");
export const DEVICE = wordSet(
  "casing outlet slot slots station machine connector plug unit box cabinet panel wire wires taar cable socket switch",
  "स्लॉट स्टेशन मशीन कनेक्टर प्लग तार वायर पैनल डिब्बा स्विच",
);

/* Words that change how a hazard word is meant. */

/** English negators that come before what they negate. */
export const NEG_BEFORE = wordSet(
  "no not without never nothing none neither nor zero dont didnt doesnt cant cannot couldnt havent hasnt isnt arent wasnt werent aint",
);
/** Negators that may follow what they negate. */
export const NEG_AFTER_EN = wordSet("no not none never isnt arent wasnt werent");
export const NEG_HI = wordSet("nahi nahin nahee nhi nai nahii naa nehi नहीं नही नहि");
export const NEG_HI_ADJACENT = wordSet("na bina ना न बिना");

export const FAULTS = wordSet(
  "charge charging charged chargin power light lights network internet signal display screen electricity bijli",
  "working work kaam kam chal chalu chalta start starting on open opening response current error code doubt",
  "fitting fit reading showing app payment card supply connect connecting",
  "चार्ज चार्जिंग काम चल चालू बिजली लाइट खुल नेटवर्क करंट पेमेंट",
);

/** Small words that may stand between a hazard word and its negator. */
export const LIGHT = wordSet(
  "a an the any is are be been being there here it its that this to of from at all in on or nor and have has i we",
  "see seen seeing saw notice noticed noticing feel feeling smell smelling look looks looking visible sign signs",
  "coming come really very too kind sort such even actually now right yet anywhere near",
  "aa aata aati aate aaya aayi aayee aai aana raha rahi rahe rha rhi rhe nikal nikla nikli nikalta nikalti nikalte",
  "to toh bhi hi bilkul kuch koi abhi ab lag laga lagi lage dikh dikha dikhi jaisa jaisi jaise wala wali ka ki ke",
  "se me mein mai pe par ya aur ho hua hui huyi yahan",
  "आ आता आती आते आया आई आयी रहा रही रहे निकल निकला निकली निकलता तो भी ही बिल्कुल कुछ कोई अभी अब लग लगा लगी",
  "दिख दिखा दिखी जैसा जैसी जैसे का की के से में पर पे या और हो हुआ हुई यहां",
);
/** What may directly follow a trailing negator when it negates the hazard. */
export const APPEARS = wordSet(
  "hai hain tha thi hu mila mili dekha dekhi seen noticed found detected today anymore more longer present visible there",
  "है हैं था थी थे मिला मिली देखा देखी आज",
);
export const PRESENT_HI = wordSet("hai hain h he है हैं");
export const PRESENT_EN = wordSet("is are theres now currently still abhi अभी");
export const DETERMINERS = wordSet("a an the any some no not koi kuch aur and or ya bhi कोई कुछ और या भी");

export const STOPPED = wordSet(
  "stop stops stopped stopping gone cleared ended over band ruk ruka ruki rukta khatam khatm bujh bujha bujhi control",
  "बंद रुक रुका रुकी खत्म बुझ बुझा बुझी",
);
export const PAST_ANYWHERE = wordSet(
  "yesterday earlier before previously ago last once kal pehle pahle parso parson",
  "कल पहले परसों",
);
export const PAST_VERB_EN = wordSet("was were had used");
export const PAST_VERB_HI = wordSet("tha thi थी था थे");
export const SINCE = wordSet("since from se से");
export const STILL = wordSet("still continues continuing bhi भी");

export const UNCERTAIN = wordSet(
  "maybe perhaps probably possibly might may could unsure think thought guess suppose if whether unless",
  "shayad shayd shyd sayad agar शायद अगर",
);
/** After a hazard word these speak of what could happen, not of what is happening. */
export const FUTURE = wordSet(
  "sakta sakti sakte jaye jaaye jayega jayegi jaega jaegi सकता सकती सकते जाए जाएगा जाएगी जायेगा जायेगी",
);
export const QUESTION_START = wordSet("is are was were does do did any kya क्या");
export const WHAT = wordSet("kya क्या");
export const DO_VERB = wordSet("kar karu karun karoon kare karen karna करूं करू करें करे करना कर");
