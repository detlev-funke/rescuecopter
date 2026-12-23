// Rahmenhandlung: Einsatztexte, Funksprüche und der Fortschritt. Hier stehen nur Texte und Auswahlregeln,
// die Darstellung liegt in briefing.ts und radio.ts.
import { Mission } from './sim';

/** Nummer der Nachtsuche; fehlt sie in der Missionsliste, lässt die Handlung sie einfach aus. */
export const SEARCH = 5;
/** Reihenfolge der Handlung. Fliegen darf man immer alles. */
const ORDER: number[] = [Mission.School, SEARCH, Mission.City, Mission.Tunnel, Mission.Everest, Mission.Commando];
/** Lichtschacht im Stollen: ab hier gilt der Tunnel als erledigt */
export const SHAFT = 400;

export interface Line { who: string; text: string }
export interface Chapter {
  day: string; place: string;
  /** Lage je Stufe; ab der letzten wird sie wiederholt */
  call: string[];
  goal: string;
  hazards: string[];
  remark: Line[];
  /** Überschriften nach geschaffter Stufe */
  done: string[];
  /** Was aus den Geretteten wurde */
  fates: string[];
  /** Fund für die Akte und Übergang zum nächsten Einsatz, nur beim ersten Mal */
  found: string;
  /** Wenn alle Maschinen verloren sind */
  lost: string;
}

/** Begrüßung im Menü, solange noch nichts geflogen wurde */
export const CREW = 'Station Kaltenjoch: drei betagte Hubschrauber, vier Leute, eine Kaffeemaschine. Seit heute früh steht das Telefon nicht mehr still.';
/** Kopf der Akte: wer wir sind und warum wir überall hinkommen */
export const POOL = 'Station Kaltenjoch: Jette sitzt in der Leitstelle, Toni bedient Winde und Schraubenschlüssel, Ada ist die Notärztin, du fliegst. Weil das Geld nicht reicht, steht die Station auch im internationalen Einsatzpool. Dann holt ein Transportflugzeug euch samt Hubschrauber ab.';

export const STORY: Record<number, Chapter> = {
  [Mission.School]: {
    day: 'Tag 1', place: 'Bergsee, direkt vor der Station',
    call: [
      'Bei Niedrigwasser kommt man zu Fuß auf die Inseln im See. Heute früh hat das Kraftwerk weiter oben Wasser abgelassen, jetzt steht der Weg brusttief unter Wasser. Eine Ausflugsgruppe sitzt fest, ein Teil davon auf den Felsnadeln am anderen Ufer.',
      'Das Kraftwerk lässt weiter Wasser ab. Jetzt sitzen auch die fest, die gestern nur zuschauen wollten.',
      'Das Wasser hat die Felsnadeln unterspült. Sie halten noch, sagt der Geologe. Er sagt es am Telefon, aus dem Auto.',
      'Das Seil am Uferweg ist gerissen, die nächste Gruppe ist abgeschnitten. Das Kraftwerk prüft, wer den Schieber geöffnet hat.',
    ],
    goal: 'Alle mit dem Seil holen und am roten H absetzen.',
    hazards: ['Felsnadeln beiderseits des Anflugs', 'Für Boote treibt zu viel Holz im Wasser'],
    remark: [
      { who: 'Toni', text: 'Schwebst du ruhig, hängt auch das Seil ruhig. Mehr Geheimnis ist da nicht.' },
      { who: 'Ada', text: 'Lieber einmal mehr abbremsen. Die Leute laufen uns nicht weg, sie können ja nicht.' },
      { who: 'Jette', text: 'Auf dem Funk ist ein Herr, der wissen will, ob sein Rucksack auch gerettet wird.' },
    ],
    done: ['Alle trocken', 'Der See ist leer', 'Niemand mehr auf den Felsen'],
    fates: [
      'Herr Ohlsen, 71, hat sein Fernglas auf der Insel vergessen und fragt, ob wir noch mal hinfliegen.',
      'Die Zwillinge aus der Schulgruppe wollen beide Pilotin werden. Ihre Lehrerin will ins Bett.',
      'Der Bootsverleiher war selbst auf der Insel. Er hatte seine Boote über Nacht nicht angebunden.',
      'Eine Kletterin hat eine leichte Unterkühlung und schwere schlechte Laune. Beides wird besser.',
      'Das Paar vom hinteren Felsen hat sich da oben verlobt. Sie sagt, es gab sonst nichts zu tun.',
      'Der Angler hat gefangen, was ihm zwischen die Stiefel schwamm. Er bringt es der Station vorbei.',
    ],
    found: 'Alle hatten dieselbe Warn-App auf dem Handy: den Lotsen. Er zeigt Grün, wenn der Weg frei ist. Er zeigte Grün, als das Wasser schon stieg.',
    lost: 'Alle drei Maschinen verloren. Die Feuerwehr holt die Übrigen mit dem Schlauchboot, es dauert bis Mitternacht.',
  },
  [SEARCH]: {
    day: 'Tag 2', place: 'Bergwald oberhalb der Station, Nacht',
    call: [
      'Eine Wandergruppe ist seit dem Nachmittag überfällig. Der Lotse hat sie über einen Steig geschickt, den ein Felssturz im Frühjahr mitgenommen hat. Die Handys sind tot, der letzte Anruf kam aus der Dämmerung.',
      'Die Bergwacht hat eine zweite Anmeldung im Hüttenbuch gefunden. Gleicher Steig, gleiche App, noch niemand zurück.',
      'Zwei Helfer der Suchmannschaft melden sich nicht mehr. Sie haben Jacken mit Reflexstreifen an, immerhin.',
    ],
    goal: 'Mit dem Scheinwerfer absuchen, die Vermissten finden und heimbringen.',
    hazards: ['Dunkelheit: Hindernisse siehst du erst im Lichtkegel', 'Kälte: Wer lange wartet, antwortet leiser'],
    remark: [
      { who: 'Ada', text: 'Achte auf alles, was nicht in den Wald gehört. Auch auf Kleinkram.' },
      { who: 'Toni', text: 'Der Scheinwerfer zieht so viel Strom wie meine Straße. Also bitte auch benutzen.' },
    ],
    done: ['Gefunden', 'Alle Namen abgehakt', 'Hüttenbuch wieder vollständig'],
    fates: [
      'Der Gruppenleiter hatte eine Papierkarte im Rucksack. Er hat sich nicht getraut, der App zu widersprechen.',
      'Ein verstauchter Knöchel, vier kalte Nasen, eine leere Thermoskanne.',
      'Die Jüngste hat die ganze Nacht mit der Trillerpfeife Zeichen gegeben. Jetzt darf sie nicht mehr.',
      'Der Hund war als Einziger ausgeruht. Er kannte den Rückweg, sagt sein Besitzer, aber ihn hat niemand gefragt.',
    ],
    found: 'Der Steig ist seit März gesperrt, die Sperrung wurde gemeldet. Im Lotsen steht zu diesem Hang: keine Einträge. Und darüber: Weg frei.',
    lost: 'Die Suche geht zu Fuß weiter. Im Morgengrauen findet die Bergwacht alle, durchgefroren und heiser.',
  },
  [Mission.City]: {
    day: 'Tag 3', place: 'Grauhafen, Neubauviertel',
    call: [
      'Ein Umspannwerk brennt, im Viertel ist der Strom weg. Die Aufzüge stehen, in den Treppenhäusern zieht Rauch hoch. Der Lotse hat allen dasselbe gesagt: nach oben. Jetzt sitzen sie auf Dächern und Gerüsten, und die Drehleitern stehen im Stau.',
      'Nächster Block, gleiches Bild. Die Treppen auf der Rückseite waren die ganze Zeit rauchfrei. Das stand nur nirgends.',
      'Der Rauch zieht um die Häuser, der Wind auch. Ein Kran hat noch Last am Haken, der Kranführer sitzt unten und schaut zu.',
      'Die Straßen sind dicht, zwei Rettungswagen stecken fest. Wer unten zwischen den Häusern liegt, muss ebenfalls mit uns raus.',
    ],
    goal: 'Leute von Dächern, Gerüsten und aus den Straßenschluchten zum Klinikum bringen.',
    hazards: ['Zwischen den Häusern bleiben nur ein paar Meter für den Rotor', 'Antennen und Kräne, manche in Bewegung'],
    remark: [
      { who: 'Toni', text: 'Der Rotor ist breiter, als du denkst. Und Beton gibt nicht nach, ich habe gefragt.' },
      { who: 'Jette', text: 'Das Klinikum hat den Landeplatz geräumt. Der Chefarzt parkt jetzt woanders, er ist beleidigt.' },
      { who: 'Ada', text: 'Erst über das Dach steigen, dann hinüber. Nicht umgekehrt.' },
    ],
    done: ['Die Dächer sind leer', 'Block geräumt', 'Alle im Klinikum'],
    fates: [
      'Die Gerüstbauer haben zu dritt eine Pizza bestellt, bevor wir kamen. Sie wurde bis zur Absperrung geliefert.',
      'Frau Demir aus dem elften Stock hat ihre Katze in der Jacke mitgebracht und uns erst im Klinikum davon erzählt.',
      'Ein Hausmeister hat zweimal Rauch eingeatmet, weil er zweimal umgekehrt ist, um abzuschließen.',
      'Die Büroleute vom Eckhaus haben oben Protokoll geführt. Punkt vier lautet: Hubschrauber, laut.',
      'Der Fahrradkurier von der Straße hat ein gebrochenes Handgelenk und will wissen, wo sein Paket ist.',
      'Ein Kind hat auf dem Dach geschlafen und ist erst beim Landen aufgewacht. Es möchte das bitte noch mal.',
    ],
    found: 'Jedes Mal stand der Lotse auf Grün. Seine Rechner stehen in einem alten Militärstollen, weil es dort kühl ist und die Miete niedrig. Toni will das Betriebsbuch sehen.',
    lost: 'Die Feuerwehr räumt die Dächer über die Treppen auf der Rückseite. Stockwerk für Stockwerk, bis zum nächsten Morgen.',
  },
  [Mission.Tunnel]: {
    day: 'Tag 5', place: 'Militärstollen, Rechenzentrum des Lotsen',
    call: [
      'Der Stollen ist breit genug zum Hineinfliegen, also seid ihr hineingeflogen. Toni hat das Betriebsbuch gerade an Bord, da fangen die Akkuschränke Feuer. Die Belegschaft ist draußen, das Tor hinter euch ist zu. Bleibt der alte Versorgungsgang, immer geradeaus.',
    ],
    goal: `Zum Lichtschacht nach ${SHAFT} m, dort gibt es Funk für das Betriebsbuch. Danach zählt jeder Meter.`,
    hazards: ['Die Feuerwalze wird schneller', 'Pfeiler und Stahltore, die nie jemand abgestellt hat'],
    remark: [
      { who: 'Toni', text: 'Auf dem Plan hat der Gang kein Ende. Das Blatt ist da abgerissen.' },
      { who: 'Jette', text: 'Im Berg höre ich euch nicht. Meldet euch am Lichtschacht.' },
    ],
    done: ['Am Lichtschacht vorbei'],
    fates: [
      'Ihr seid durch einen Querschlag ins Freie gekommen, zu Fuß und schwarz im Gesicht. Der Hubschrauber bleibt drin.',
      'Ein Notausstieg, zwei Leitern, eine Wiese mit sehr erstaunten Kühen. Alle heil. Außer dem Hubschrauber.',
      'Der Brandschutztrupp hat euch am dritten Quergang aufgelesen und gefragt, was ein Hubschrauber im Stollen macht. Gute Frage.',
    ],
    found: 'Das Betriebsbuch ist gesendet. Eine Zeile fällt auf: Die Höhenstation am Everest meldet seit neun Tagen denselben Wert. Windstill, minus elf Grad. Auf achttausend Metern.',
    lost: '',
  },
  [Mission.Everest]: {
    day: 'Tag 6', place: 'Mount Everest, Basislager auf 5400 m',
    call: [
      'Der Lotse hat den Gipfeltag freigegeben: windstill. Darauf sind drei Expeditionen gleichzeitig losgegangen. Seit gestern bläst es, jetzt hocken sie in Biwaks am Grat. Wir waren im Einsatzpool die Einzigen mit Höhenzulassung, also hat uns ein Transportflugzeug samt Maschine hergebracht.',
      'Eine Seilschaft ist bis unter den Gipfel gekommen und dort geblieben. Die Luft trägt da oben kaum noch, uns auch nicht.',
      'Es schneit in die Biwaks. Ein Lager hat die Zelte aufgegeben und Eistürme als Windschutz genommen. Gemütlich für sie, eng für dich.',
    ],
    goal: 'Leute aus den Biwaks holen und zum Basislager bringen. Tankplatz auf halber Strecke.',
    hazards: ['Dünne Luft: weniger Auftrieb, träger Schub', 'Böen am Grat, Eistürme neben den Biwaks'],
    remark: [
      { who: 'Toni', text: 'Da oben hat die Maschine ein Drittel weniger Luft. Ich übrigens auch.' },
      { who: 'Ada', text: 'Wer oben sitzt und sagt, ihm sei warm, kommt zuerst mit.' },
      { who: 'Toni', text: 'Unterwegs kommen wir an der Höhenstation vorbei. Ich mache ein Foto.' },
    ],
    done: ['Vom Berg herunter', 'Der Grat ist leer', 'Alle im Basislager'],
    fates: [
      'Ein Bergsteiger hat zwei Zehen weniger und nennt das eine gute Quote.',
      'Der Expeditionsleiter hat den Aufstieg drei Jahre geplant und den Wetterbericht drei Sekunden gelesen.',
      'Die Köchin aus Lager zwei hat für alle Tee gekocht, bis das Gas aus war. Sie bekommt den Fensterplatz.',
      'Zwei konkurrierende Expeditionen teilen sich jetzt ein Zelt und eine Meinung über den Lotsen.',
      'Der Jüngste wollte den Gipfel für ein Foto. Er hat eins von unserer Kufe, gestochen scharf.',
      'Ihr Sauerstoff reichte noch für zwanzig Minuten. Das haben wir ihr erst im Basislager gesagt.',
    ],
    found: 'Tonis Foto zeigt einen Eisklotz mit einem Windrad darin. Der Lotse hält „keine Änderung“ für „keine Gefahr“. Dreimal Einspruch hat dagegen nur eine erhoben: die Entwicklerin Ilse Thorn. Ihr letztes Lebenszeichen kam von einer Funkstation in der Wüste.',
    lost: 'Der Wind legt sich am dritten Tag. Die Expeditionen steigen aus eigener Kraft ab, langsam und einer nach dem anderen.',
  },
  [Mission.Commando]: {
    day: 'Tag 8', place: 'Wüste, Stützpunkt des Einsatzpools',
    call: [
      'Ilse Thorn und ihr Wartungstrupp wollten die Funkstation des Lotsen von Hand abschalten. Der Lotse führte sie auf freiem Weg mitten ins Gebiet einer Miliz. Seitdem sitzen sie als Geiseln im Bunker. Ein Trupp des Pools holt sie da raus, wir fliegen ihn hin. Auf dem Formular stand „Personentransport“.',
      'Der Rest vom Wartungstrupp sitzt im nächsten Stützpunkt. Die Miliz weiß inzwischen, dass wir kommen.',
      'Neue Stellung, mehr Flak. Truppführer Falk nennt das eine Einladung. Er meint das ernst.',
    ],
    goal: 'Trupp am roten Kreuz absetzen, den Bunker abwarten, Geiseln heimbringen.',
    hazards: ['Flak auf den Kuppen: Hinter Dünen trifft sie dich nicht', 'Kampfjets nur für wenige Anflüge'],
    remark: [
      { who: 'Falk', text: 'Tief anfliegen, kurz schweben, weg. Den Rest machen wir.' },
      { who: 'Toni', text: 'Ich habe für Schneeketten und Seilwinden unterschrieben. Von Flak stand da nichts.' },
      { who: 'Ada', text: 'Verbandskasten ist voll. Ich hätte ihn gern voll zurück.' },
    ],
    done: ['Alle Geiseln in Sicherheit', 'Bunker leer, Kabine voll', 'Zurück über der Linie'],
    fates: [
      'Der Funktechniker hat im Bunker die Klimaanlage repariert. Aus Langeweile, sagt er. Die Wachen waren sehr freundlich danach.',
      'Falk hat eine Schramme an der Stirn, vom Türrahmen. Er möchte, dass im Bericht etwas anderes steht.',
      'Eine Technikerin hat elf Tage lang Strichlisten geführt und sich um einen Tag verzählt. Das ärgert sie mehr als der Bunker.',
      'Der Fahrer des Konvois fährt ab jetzt nach Sternen, sagt er. Die hätten noch nie „Weg frei“ behauptet.',
    ],
    found: 'Ilse Thorn sitzt hinten in der Kabine und sagt lange nichts. Dann: „Grün heißt nicht, dass der Weg frei ist. Grün heißt, dass keine Meldung da ist. Das habe ich dreimal gemeldet.“ Sie hat den Hauptschlüssel für den Lotsen dabei.',
    lost: 'Der Trupp schlägt sich zu Fuß durch und verhandelt. Die Geiseln kommen eine Woche später frei, gegen Diesel und eine Klimaanlage.',
  },
};

// ---------- Schluss ----------
export const FINALE = {
  title: 'Der Hauptschlüssel',
  text: 'Vierhundert Gemeinden verlassen sich auf den Lotsen, viele haben ihre Wetterwarten dafür geschlossen. Ilse Thorn kann ihn heute Nacht ändern, danach sperrt die Firma ihren Zugang. Sie fragt euch. Ihr wart schließlich überall dabei.',
  options: [
    { id: 'aus', name: 'Abschalten', text: 'Kein falsches Grün mehr. Aber auch keine Warnung, bis wieder Leute in den Warten sitzen.' },
    { id: 'grau', name: 'Auf Grau stellen', text: 'Wo Daten fehlen, steht künftig „Keine Daten“. Der Lotse läuft weiter, und die Firma auch.' },
  ],
  end: {
    aus: 'Der Lotse ist aus. In den ersten Wochen klingelt bei Jette doppelt so oft das Telefon. Dann sitzen in vier Tälern wieder Leute in den Wetterwarten. Einer meldet gleich am ersten Morgen: „Nebel. Ich sehe nichts. Bleibt zu Hause.“ Es ist die beste Warnung des Jahres. Kaltenjoch bekommt Geld für eine neue Winde. Toni misstraut ihr.',
    grau: 'Am Morgen ist die Karte grau, fast die ganze. Die Firma nennt es eine Störung. Ilse Thorn nennt es die erste ehrliche Karte. Seitdem rufen die Leute wieder an, bevor sie losgehen, und Jette hat sich eine größere Tasse gekauft. Ilse Thorn hat jetzt einen Schreibtisch in Kaltenjoch. Er steht neben dem Kraftstofflager, das war noch frei.',
  } as Record<string, string>,
};
/** Zeile statt eines Funds, wenn die Handlung zu Ende ist oder der Einsatz schon bekannt war */
export const AGAIN: Record<string, string> = {
  aus: 'Gemeldet hat das diesmal ein Mensch in einer Wetterwarte. Mit Uhrzeit und Unterschrift.',
  grau: 'Der Lotse stand hier auf „Keine Daten“. Losgegangen sind sie trotzdem, aber sie haben vorher angerufen.',
};

// ---------- Funk ----------
// Höchstens zwei Zeilen am Bildrand, jede nur einmal je Flug. Das dritte Feld begrenzt eine Zeile auf bestimmte Einsätze.
export type Call = [who: string, text: string, only?: number[]];
const S = Mission.School, Y = Mission.City, E = Mission.Everest, T = Mission.Tunnel, K = Mission.Commando;
export const RADIO = {
  /** Kurz nach dem Abheben; für das zweite Handy im Koop zugleich die Kurzfassung der Lage */
  start: [
    ['Jette', 'Kaltenjoch hört. Die Leute sitzen auf den Inseln und den Felsnadeln dahinter.', [S]],
    ['Jette', 'Leitstelle an alle: Der Weg über den See ist weg. Wir haben freie Bahn.', [S]],
    ['Jette', 'Der Luftraum ist frei. Leute auf Dächern, auf Gerüsten und unten in den Straßen.', [Y]],
    ['Jette', 'Das Klinikum wartet. Rauch zieht in die Treppenhäuser, also zügig.', [Y]],
    ['Jette', 'Basislager hört. Die Biwaks liegen am Grat, je weiter, desto höher.', [E]],
    ['Ada', 'Sauerstoff an. Ja, du auch.', [E]],
    ['Toni', 'Das Tor ist zu, hinter uns brennt es. Ich wäre für vorwärts.', [T]],
    ['Toni', 'Betriebsbuch ist festgeschnallt. Ich auch. Los.', [T]],
    ['Falk', 'Trupp ist bereit. Unten bleiben, die Dünen sind unser Freund.', [K]],
    ['Falk', 'Absetzen am roten Kreuz. Bis dahin genießen wir die Aussicht auf Sand.', [K]],
    ['Jette', 'Leitstelle hört. Letztes Handysignal im Hang vor euch, seitdem nichts.', [SEARCH]],
    ['Ada', 'Augen auf. Sie sehen uns lange, bevor wir sie sehen.', [SEARCH]],
  ],
  grab: [
    ['Toni', 'Hab ihn am Haken. Halt sie ruhig, ich hole ein.'],
    ['Toni', 'Eingehakt. Jetzt bitte keine Kunststücke.'],
    ['Toni', 'Sitzt. Kommt hoch.'],
  ],
  aboard: [
    ['Ada', 'Drin. Etwas blass, sonst gut.'],
    ['Ada', 'Hab sie. Decke, Tee, weiter.'],
    ['Ada', 'Willkommen an Bord. Nichts anfassen.'],
  ],
  full: [
    ['Toni', 'Kabine ist voll. Erst abladen, dann weiter.'],
    ['Ada', 'Mehr passen nicht rein. Nach Hause bitte.'],
  ],
  saved: [
    ['Jette', 'Erste Übergabe notiert.'],
    ['Jette', 'Angekommen. Der Bus steht bereit.', [S]],
    ['Jette', 'Klinikum übernimmt.', [Y]],
  ],
  last: [
    ['Jette', 'Nur noch einer draußen.'],
    ['Ada', 'Einer fehlt noch. Den holen wir auch.'],
  ],
  home: [
    ['Jette', 'Das waren alle. Kommt heim, solange das Wetter mitspielt.'],
    ['Ada', 'Alle an Bord. Hier hinten will jeder zuerst raus, also flott.'],
    ['Toni', 'Vollzählig. Jetzt nur noch heil runter.'],
  ],
  homeOk: [
    ['Jette', 'Das war schnell. Ich schreibe es auf.'],
    ['Toni', 'Früher als gedacht. Ich hatte schon auf später gewettet.'],
  ],
  medic: [
    ['Ada', 'Einer davon ist schwer verletzt. Den zuerst, der gelbe Pfeil zeigt hin.'],
    ['Ada', 'Eine Unterkühlung, Stufe zwei. Die kann nicht warten, alle anderen können.', [S, E, SEARCH]],
    ['Ada', 'Rauchvergiftung. Der Pfeil zeigt den Weg, die Uhr läuft.', [Y]],
    ['Ada', 'Eine Geisel hat eine Schusswunde. Die nehmen wir als Erste mit.', [K]],
  ],
  medicHalf: [
    ['Ada', 'Halbzeit. Für den Dringenden, meine ich.'],
    ['Ada', 'Er antwortet noch, aber in kurzen Sätzen.'],
  ],
  medicLow: [
    ['Ada', 'Es wird eng. Jetzt oder mit viel Glück.'],
    ['Ada', 'Zwanzig Sekunden. Kein Drama, aber fast.'],
  ],
  medicOk: [
    ['Ada', 'Rechtzeitig. Puls ist da, Laune auch.'],
    ['Ada', 'Den habe ich. Das war knapp genug.'],
    ['Ada', 'Stabil. Gut geflogen.'],
  ],
  medicLate: [
    ['Ada', 'Zu lange gewartet. Er schafft es, aber das wird ein langer Klinikaufenthalt.'],
    ['Ada', 'Die Zeit ist um. Er hält noch durch. Holen müssen wir ihn trotzdem.'],
  ],
  rock: [
    ['Jette', 'Achtung, eine der Felsnadeln gibt nach. Wer da oben steht, muss zuerst weg.', [S]],
    ['Jette', 'Ein Gerüst löst sich von der Wand. Da steht noch jemand drauf, der muss zuerst weg.', [Y]],
  ],
  rockFall: [
    ['Toni', 'Da geht er hin, ein ganzes Stück tiefer. Und er steht noch.', [S]],
    ['Toni', 'Der Fels ist abgesackt. Ich hätte ihn als Statiker nicht unterschrieben.', [S]],
    ['Toni', 'Das Gerüst ist runtergerutscht und hängt jetzt tiefer. Handwerk von gestern.', [Y]],
  ],
  extra: [
    ['Jette', 'Nachalarm. Da ist noch jemand, der sich vorhin nicht gemeldet hat.'],
    ['Jette', 'Noch ein Anruf. Ein Mensch, ein Taschentuch zum Winken. Der Pfeil weiß, wo.'],
    ['Jette', 'Auf der Liste fehlte einer. Jetzt steht er drauf.'],
  ],
  gust: [
    ['Jette', 'Der Wind legt zu, es wird böiger. Haltet Abstand zu allem, was fest ist.'],
    ['Toni', 'Der Windsack steht waagrecht. Rechne mit Schubsern.'],
    ['Falk', 'Sand kommt auf. Schön für uns, schlecht für deinen Rotor.', [K]],
  ],
  padShut: [
    ['Jette', 'Auf dem Tankplatz draußen steht ein Tankwagen mit Panne. Der Platz ist vorerst gesperrt.'],
  ],
  padOpen: [
    ['Jette', 'Der Tankwagen ist weg. Tankplatz draußen wieder frei.'],
  ],
  fuelLow: [
    ['Toni', 'Noch ein Viertel im Tank. Ich sage das nur einmal freundlich.'],
    ['Toni', 'Sprit wird knapp. Tankplatz anfliegen, bevor der Tankplatz uns anfliegt.'],
  ],
  fuelOut: [
    ['Toni', 'Der Tank ist so gut wie leer. Runter, egal wo es flach ist.'],
    ['Toni', 'Wir fliegen auf Dämpfen. Landen. Jetzt.'],
  ],
  refuel: [
    ['Toni', 'Ich tanke. Einmal kurz nichts anfassen.'],
    ['Toni', 'Schlauch sitzt. Fünf Sekunden Pause für alle.'],
  ],
  rotor: [
    ['Toni', 'Drehzahl! Weniger Schub, sonst wird das hier ein Fahrstuhl.'],
    ['Toni', 'Der Rotor wird langsam. Hebel zurück, dann fängt er sich.'],
  ],
  damage: [
    ['Toni', 'Da war was. Am Tankplatz kann ich flicken.'],
    ['Toni', 'Das kostet mich ein Wochenende. Am Tankplatz richte ich das Gröbste.'],
  ],
  wreck: [
    ['Toni', 'Die Maschine hält noch einen Rempler aus. Vielleicht. Zum Tankplatz, bitte.'],
    ['Toni', 'Ich zähle gerade die Teile, die noch dran sind. Lande sie, solange es zählt.'],
  ],
  near: [
    ['Toni', 'Da hätte keine Zeitung mehr dazwischen gepasst.'],
    ['Ada', 'Hier hinten haben eben alle kurz die Luft angehalten.'],
    ['Toni', 'Den Lack brauchen wir noch.'],
  ],
  idle: [
    ['Jette', 'Leitstelle an Hubschrauber: Alles in Ordnung bei euch?'],
    ['Toni', 'Ich will nicht drängeln. Aber der Sprit läuft mit.'],
    ['Ada', 'Von hier aus kann ich niemandem helfen.'],
  ],
  thunder: [
    ['Jette', 'Das Gewitter ist jetzt über euch. Niedrig und kurz bleiben.'],
    ['Toni', 'Blitz. Wir sind übrigens aus Metall.'],
  ],
  fell: [
    ['Ada', 'Abgerutscht! Der Schirm ist auf. Langsamer beim nächsten Mal.'],
    ['Toni', 'Er war am Haken, dann war er an der Wand. Bitte ruhiger fliegen.'],
  ],
  crash: [
    ['Jette', 'Alle ausgestiegen. Die nächste Maschine ist warm.'],
    ['Toni', 'Uns geht es gut. Der Maschine eher nicht.'],
    ['Jette', 'Ich trage ein: Landung, ungeplant.'],
  ],
  crashLast: [
    ['Jette', 'Das ist unser letzter Hubschrauber. Danach haben wir nur noch das Fahrrad.'],
  ],
  flak: [
    ['Falk', 'Flak! Runter hinter die Düne.'],
    ['Falk', 'Sie haben uns gesehen. Tempo wechseln, dann schießen sie vorbei.'],
  ],
  gun: [
    ['Falk', 'Stellung ist still. Danke an die Kollegen mit dem lauten Flugzeug.'],
  ],
  jets: [
    ['Falk', 'Jets sind unterwegs. Halte Abstand vom Ziel.'],
  ],
  dropped: [
    ['Falk', 'Sind unten. Geh in Deckung, wir klopfen an.'],
    ['Falk', 'Boden unter den Stiefeln. Such dir eine Düne, das dauert nicht lange.'],
  ],
  bunker: [
    ['Falk', 'Bunker ist offen, alle Geiseln leben. Komm sie holen.'],
  ],
  high: [
    ['Toni', 'Ab hier hebt jeder Meter weniger. Schieb früh nach, bremse früh.', [E]],
    ['Toni', 'Der Kasten da vorn mit dem Windrad: komplett vereist. Foto ist gemacht.', [E]],
  ],
  heat: [
    ['Toni', 'Mir wird der Nacken warm. Das ist kein Kompliment.', [T]],
    ['Toni', 'Das Feuer holt auf. Schneller, auch wenn es eng ist.', [T]],
  ],
  shaft: [
    ['Jette', 'Ich höre euch! Betriebsbuch kommt an. Der Schacht ist zu eng, also weiter geradeaus.', [T]],
  ],
  deep: [
    ['Toni', 'Ein Kilometer. Wer gräbt denn so was?', [T]],
  ],
  deeper: [
    ['Toni', 'Zwei Kilometer. Ich nehme alles zurück, was ich über den Gang gesagt habe.', [T]],
  ],
  bump: [
    ['Toni', 'Rempler. Nichts verbogen, was man nicht zurückbiegen kann.'],
    ['Toni', 'Das war der Fels. Er war zuerst da.', [S, E, SEARCH]],
  ],
  blade: [
    ['Toni', 'Ein Blatt hat was erwischt. Spürst du das Rütteln? Ich auch.'],
  ],
  found: [
    ['Ada', 'Da! Im Lichtkegel, da winkt jemand.', [SEARCH]],
    ['Toni', 'Ich sehe eine Jacke. Und da steckt jemand drin.', [SEARCH]],
  ],
  clue: [
    ['Ada', 'Das gehört einem von ihnen. Sie sind in der Nähe.', [SEARCH]],
    ['Toni', 'Da liegt was. Kein Müll, dafür ist es zu ordentlich.', [SEARCH]],
  ],
  flare: [
    ['Jette', 'Die Bergwacht meldet ein Leuchtsignal. Habt ihr es auch gesehen?', [SEARCH]],
  ],
} satisfies Record<string, Call[]>;
export type Cue = keyof typeof RADIO;

// ---------- Fortschritt ----------
export interface Camp { done: Record<string, boolean>; end?: string; flights: number }
/** Alte Spielstände kennen nur Stufen und Rekorde: Daraus ergibt sich, was schon geschafft war. */
export function camp(old: Partial<Camp> | undefined, stage: Record<string, number>, best: Record<string, number>): Camp {
  const c: Camp = { flights: 0, ...old, done: { ...old?.done } };
  for (const m of ORDER) if ((stage[m] ?? 1) > 1) c.done[m] = true;
  if ((best[Mission.Tunnel] ?? 0) >= SHAFT) c.done[Mission.Tunnel] = true;
  return c;
}
/** Einsätze der Handlung, die es in dieser Version gibt */
export const chapters = (have: number[]) => ORDER.filter((m) => have.includes(m) && STORY[m]);
export const nextUp = (c: Camp, have: number[]) => chapters(have).find((m) => !c.done[m]) ?? -1;
/** Texte je Stufe wechseln; nach dem letzten geht es beim zweiten weiter, denn der erste ist die Eröffnung. */
export const at = <V>(list: V[], stage: number): V => list[stage <= list.length ? stage - 1 : 1 + ((stage - 2) % Math.max(1, list.length - 1))] ?? list[0];
