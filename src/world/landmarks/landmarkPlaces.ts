/**
 * The landmarks of greater Stockholm that have a detailed model (landmarkSource.ts): what each
 * is called, what is known of it, and where it stands.
 *
 * Written down rather than read from the models, which carry neither name nor year and come in
 * long after the ground is laid (landmarkLayer.ts), and only round the player: the search has to
 * know of all of them, and the ground has to be level before the world is built on it
 * (landmarkGround.ts). Names, years and architects are from OpenStreetMap and Wikidata, with some
 * well known ones filled in by hand; a fact that the two gave differently or that was the
 * institution's rather than the building's is left out. A landmark missing here still shows and can still be inspected.
 */
import { lngLatToLocal } from '@/world/geo';
import type { LngLat, LocalPoint } from '@/world/types';

export interface LandmarkPlace {
  name: string;
  /** What it is, in the words the inspector and the search show. */
  kind: string;
  /** Its middle, lng then lat. */
  at: readonly [number, number];
  /** The rectangle it stands on: width and depth in metres, and the degrees its width is
   * turned from east toward south. */
  size: readonly [number, number, number];
  /** Open street beside it, lng then lat: where a player sent to it is set down, since the
   * middle of a landmark is inside its walls. */
  stand: readonly [number, number];
  built?: string;
  architect?: string;
  /** Other names people look for it by. */
  also?: string;
  /** Why the ground under it is left as it is: it lies in the water, or is built up against a
   * cliff that it climbs. Katarinahissen levelled was a bank down from Mosebacke across Slussen,
   * with every street there leaning on it. */
  stands?: 'afloat' | 'cliff';
}

export const LANDMARK_PLACES: readonly LandmarkPlace[] = [
  { name: '3Arena', kind: 'Arena', at: [18.08461, 59.29111], size: [230, 173, 64], stand: [18.08609, 59.29230], built: '2013', architect: 'White arkitekter', also: 'Tele2 Arena' },
  { name: 'Abbamuseet', kind: 'Museum', at: [18.09639, 59.32490], size: [69, 61, 66], stand: [18.09710, 59.32538], built: '2013', also: 'ABBA The Museum' },
  { name: 'Af Chapman', kind: 'Sailing ship', at: [18.08023, 59.32529], size: [75, 11, 78], stand: [18.08105, 59.32539], built: '1888', stands: 'afloat' },
  { name: 'Arch', kind: 'Sculpture', at: [18.07746, 59.32822], size: [17, 15, 0], stand: [18.07734, 59.32852] },
  { name: 'Armémuseum', kind: 'Museum', at: [18.08032, 59.33484], size: [132, 30, 21], stand: [18.07889, 59.33469], also: 'Army Museum' },
  { name: 'Arvfurstens palats', kind: 'Palace', at: [18.06758, 59.32903], size: [65, 38, 62], stand: [18.06649, 59.32909], built: '1794', architect: 'Erik Palmstedt' },
  { name: 'Aula Medica', kind: 'Lecture hall', at: [18.02732, 59.34861], size: [92, 55, 35], stand: [18.02579, 59.34872] },
  { name: 'Avicii Arena', kind: 'Arena', at: [18.08251, 59.29365], size: [208, 151, 0], stand: [18.08429, 59.29486], built: '1989', architect: 'Berg Arkitektkontor', also: 'Globen, Ericsson Globe' },
  { name: 'Berwaldhallen', kind: 'Concert hall', at: [18.10042, 59.33333], size: [52, 79, 22], stand: [18.10110, 59.33290], built: '1979', architect: 'Erik Ahnborg and Sune Lindström' },
  { name: 'Biologiska museet', kind: 'Museum', at: [18.09770, 59.32712], size: [34, 28, 71], stand: [18.09853, 59.32715], built: '1893', architect: 'Agi Lindegren' },
  { name: 'Biomedicum', kind: 'Research building', at: [18.02621, 59.34907], size: [79, 77, 44], stand: [18.02451, 59.34904] },
  { name: 'Blå tornet', kind: 'Home of the Strindberg Museum', at: [18.05652, 59.33842], size: [29, 27, 63], stand: [18.05590, 59.33811], built: '1907', architect: 'Georg Hagström and Frithiof Ekman', also: 'Strindbergsmuseet' },
  { name: 'Bondeska palatset', kind: 'Supreme Court', at: [18.06644, 59.32626], size: [74, 35, 51], stand: [18.06757, 59.32626], built: '1673', architect: 'Nicodemus Tessin the Elder and Jean de la Vallée', also: 'Högsta domstolen' },
  { name: 'Bonnierhuset', kind: 'Office building', at: [18.04093, 59.33754], size: [125, 87, 12], stand: [18.04300, 59.33801] },
  { name: 'Bonniers konsthall', kind: 'Art gallery', at: [18.04269, 59.33709], size: [86, 32, 15], stand: [18.04182, 59.33759], built: '2006' },
  { name: 'Bredablick', kind: 'Viewing tower at Skansen', at: [18.10811, 59.32731], size: [13, 13, 11], stand: [18.10734, 59.32730], built: '1870s' },
  { name: 'Börshuset', kind: 'Home of the Nobel Prize Museum', at: [18.07067, 59.32536], size: [44, 55, 75], stand: [18.07016, 59.32479], architect: 'Erik Palmstedt', also: 'Nobelprismuseet, Nobel Museum' },
  { name: 'China Teatern', kind: 'Theatre', at: [18.07321, 59.33250], size: [32, 34, 78], stand: [18.07411, 59.33265], built: '1928', architect: 'Albin Stark' },
  { name: 'Cirkus', kind: 'Theatre', at: [18.09973, 59.32497], size: [67, 88, 21], stand: [18.10078, 59.32551], built: '1892' },
  { name: 'Dramaten', kind: 'Theatre', at: [18.07700, 59.33327], size: [53, 61, 23], stand: [18.07660, 59.33269], built: '1908', architect: 'Fredrik Lilljekvist', also: 'Kungliga Dramatiska Teatern' },
  { name: 'Drottningholms slott', kind: 'Palace', at: [17.88684, 59.32167], size: [162, 55, 70], stand: [17.88584, 59.32149], architect: 'Nicodemus Tessin the Elder and the Younger' },
  { name: 'Edvard Andersons växthus', kind: 'Greenhouse', at: [18.04670, 59.36900], size: [92, 57, 72], stand: [18.04577, 59.36886], built: '1995' },
  { name: 'Ekotemplet', kind: 'Pavilion', at: [18.11264, 59.31974], size: [5, 5, 30], stand: [18.11286, 59.31994] },
  { name: 'Engelbrektskyrkan', kind: 'Church', at: [18.06762, 59.34411], size: [39, 56, 77], stand: [18.06900, 59.34435], built: '1914', architect: 'Lars Israel Wahlman' },
  { name: 'Engelska kyrkan', kind: 'Church', at: [18.10228, 59.33263], size: [47, 29, 11], stand: [18.10129, 59.33277], built: '1866', architect: 'James Souttar', also: 'English Church' },
  { name: 'Eric Ericsonhallen', kind: 'Concert hall', at: [18.08248, 59.32638], size: [40, 41, 7], stand: [18.08182, 59.32689], built: '1842', architect: 'Fredrik Blom', also: 'Skeppsholmskyrkan' },
  { name: 'Etnografiska museet', kind: 'Museum', at: [18.12066, 59.33264], size: [107, 81, 5], stand: [18.12011, 59.33328], built: '1978', architect: 'Jan Gezelius and Gunnar Mattsson' },
  { name: 'Femte Hötorgsskrapan', kind: 'Office tower', at: [18.06455, 59.33314], size: [17, 44, 65], stand: [18.06562, 59.33282], architect: 'David Helldén, Sven Markelius and others', also: 'Sergels torg' },
  { name: 'Finska kyrkan', kind: 'Church', at: [18.07233, 59.32566], size: [32, 21, 1], stand: [18.07235, 59.32601], built: '1725' },
  { name: 'Förtjusningen', kind: 'Tower block', at: [18.01003, 59.34017], size: [43, 63, 3], stand: [18.00951, 59.33944] },
  { name: 'Gasometer', kind: 'Concert hall', at: [18.09116, 59.35714], size: [57, 57, 35], stand: [18.09214, 59.35671], also: 'Gasklockan' },
  { name: 'Glädjen', kind: 'Tower block', at: [18.01230, 59.34006], size: [36, 58, 3], stand: [18.01158, 59.34073] },
  { name: 'Gustaf Vasa kyrka', kind: 'Church', at: [18.04759, 59.34251], size: [52, 50, 17], stand: [18.04827, 59.34310], built: '1906', architect: 'Agi Lindegren' },
  { name: 'Gustav III', kind: 'Statue', at: [18.07500, 59.32674], size: [17, 15, 0], stand: [18.07446, 59.32656], built: '1808' },
  { name: 'Göta Lejon', kind: 'Theatre', at: [18.07434, 59.31392], size: [63, 65, 76], stand: [18.07306, 59.31406] },
  { name: 'Handelshögskolan', kind: 'University', at: [18.05691, 59.34162], size: [74, 44, 63], stand: [18.05806, 59.34125] },
  { name: 'Hedvig Eleonora kyrka', kind: 'Church', at: [18.08054, 59.33522], size: [49, 43, 23], stand: [18.07931, 59.33484], built: '1737', architect: 'Jean de la Vallée and Göran Josuæ Adelcrantz' },
  { name: 'Hovet', kind: 'Ice hockey arena', at: [18.08188, 59.29489], size: [133, 100, 0], stand: [18.08355, 59.29479], also: 'Johanneshov' },
  { name: 'Högalidskyrkan', kind: 'Church', at: [18.03736, 59.31746], size: [114, 74, 88], stand: [18.03584, 59.31674], built: '1923', architect: 'Ivar Tengbom' },
  { name: 'Högvakten', kind: 'Guardhouse', at: [18.08129, 59.32630], size: [43, 14, 63], stand: [18.08059, 59.32644], built: '1777' },
  { name: 'Hötorgsskraporna', kind: 'Office towers', at: [18.06402, 59.33390], size: [202, 57, 71], stand: [18.06243, 59.33401], architect: 'David Helldén, Sven Markelius and others' },
  { name: 'Immanuelskyrkan', kind: 'Church', at: [18.06311, 59.34243], size: [53, 46, 63], stand: [18.06252, 59.34195], built: '1974' },
  { name: 'Johannes brandstation', kind: 'Fire station', at: [18.06541, 59.33766], size: [109, 64, 85], stand: [18.06417, 59.33775], built: '1878' },
  { name: 'Judiska museet', kind: 'Museum', at: [18.07311, 59.32387], size: [18, 16, 1], stand: [18.07245, 59.32406] },
  { name: 'Junibacken', kind: "Children's museum", at: [18.08913, 59.32950], size: [37, 81, 76], stand: [18.09019, 59.32976], built: '1996', also: 'Astrid Lindgren' },
  { name: 'Karl XV', kind: 'Statue', at: [18.09728, 59.32774], size: [21, 15, 59], stand: [18.09727, 59.32738], built: '1909' },
  { name: 'Karlbergs slott', kind: 'Palace', at: [18.02197, 59.34117], size: [64, 214, 82], stand: [18.01952, 59.34116] },
  { name: 'Kastellet', kind: 'Castle', at: [18.09015, 59.32260], size: [31, 30, 89], stand: [18.09031, 59.32214], built: '1848', architect: 'Fredrik Blom', also: 'Kastellholmen' },
  { name: 'Katarina kyrka', kind: 'Church', at: [18.07816, 59.31705], size: [50, 52, 76], stand: [18.07683, 59.31750], built: '1695', architect: 'Jean de la Vallée' },
  { name: 'Katarinahissen', kind: 'Lift and viewpoint', at: [18.07380, 59.31947], size: [119, 56, 31], stand: [18.07368, 59.32025], built: '1936', architect: 'Eskil Sundahl and Olof Thunström', also: 'Gondolen, KF-huset', stands: 'cliff' },
  { name: 'Klara kyrka', kind: 'Church', at: [18.06157, 59.33120], size: [62, 32, 9], stand: [18.06168, 59.33189], built: '1570s' },
  { name: 'Klätterverket, Gasverket', kind: 'Climbing hall', at: [18.09016, 59.35749], size: [56, 100, 39], stand: [18.08986, 59.35825], also: 'Gasklockan' },
  { name: 'Konserthuset', kind: 'Concert hall', at: [18.06315, 59.33509], size: [51, 61, 63], stand: [18.06401, 59.33555], built: '1926', architect: 'Ivar Tengbom' },
  { name: 'Konstakademien', kind: 'Palace', at: [18.06428, 59.32882], size: [48, 44, 63], stand: [18.06491, 59.32929] },
  { name: 'Kristallvertikalaccent', kind: 'Glass obelisk', at: [18.06520, 59.33257], size: [40, 45, 67], stand: [18.06407, 59.33253], built: '1974', also: 'Sergels torg, Glaspelaren' },
  { name: 'Kronobageriet', kind: 'Home of Scenkonstmuseet', at: [18.07819, 59.33363], size: [20, 99, 24], stand: [18.07792, 59.33292], also: 'Scenkonstmuseet' },
  { name: 'Kungliga Operan', kind: 'Opera house', at: [18.07050, 59.32975], size: [67, 116, 64], stand: [18.07184, 59.33032], built: '1898', architect: 'Axel Anderberg', also: 'Operan, Royal Opera' },
  { name: 'Kungliga biblioteket', kind: 'Library', at: [18.07224, 59.33833], size: [109, 62, 22], stand: [18.07296, 59.33882], built: '1878', architect: 'Gustaf Dahl', also: 'National Library, KB' },
  { name: 'Kungsholms kyrka', kind: 'Church', at: [18.04876, 59.32893], size: [44, 45, 15], stand: [18.04994, 59.32901], built: '1688', architect: 'Mathias Spieler' },
  { name: 'Kvarteret Cephalus', kind: 'Parliament building', at: [18.06806, 59.32607], size: [84, 62, 3], stand: [18.06841, 59.32664] },
  { name: 'Liljevalchs konsthall', kind: 'Art gallery', at: [18.09600, 59.32540], size: [84, 65, 66], stand: [18.09705, 59.32496], built: '1916', architect: 'Carl Bergsten' },
  { name: 'Maria Magdalena kyrka', kind: 'Church', at: [18.06722, 59.31898], size: [34, 55, 89], stand: [18.06731, 59.31953], built: '1634' },
  { name: 'Moderna museet', kind: 'Museum', at: [18.08420, 59.32629], size: [264, 88, 55], stand: [18.08407, 59.32521], built: '1998', architect: 'Rafael Moneo', also: 'ArkDes, Modern Museum' },
  { name: 'Nationalmuseum', kind: 'Museum', at: [18.07847, 59.32860], size: [80, 104, 51], stand: [18.07826, 59.32939], built: '1866', architect: 'Friedrich August Stüler' },
  { name: 'Naturhistoriska riksmuseet', kind: 'Museum', at: [18.05388, 59.36906], size: [202, 163, 75], stand: [18.05136, 59.36995], built: '1916', architect: 'Axel Anderberg' },
  { name: 'Nordiska Kompaniet', kind: 'Department store', at: [18.06901, 59.33321], size: [85, 96, 85], stand: [18.07070, 59.33274], built: '1915', architect: 'Ferdinand Boberg', also: 'NK' },
  { name: 'Nordiska museet', kind: 'Museum', at: [18.09384, 59.32914], size: [155, 58, 52], stand: [18.09573, 59.32918], built: '1907', architect: 'Isak Gustaf Clason' },
  { name: 'Norra Kungstornet', kind: 'Office tower', at: [18.06569, 59.33588], size: [61, 19, 81], stand: [18.06613, 59.33656], built: '1924', architect: 'Sven Wallander', also: "Kungstornen, King's Tower" },
  { name: 'Norra Tornen, Helix', kind: 'Tower block', at: [18.03302, 59.34564], size: [16, 39, 56], stand: [18.03170, 59.34536], architect: 'Reinier de Graaf, OMA' },
  { name: 'Norra Tornen, Innovationen', kind: 'Tower block', at: [18.03421, 59.34610], size: [16, 39, 56], stand: [18.03282, 59.34620], architect: 'Reinier de Graaf, OMA' },
  { name: 'Obelisken', kind: 'Monument', at: [18.07152, 59.32588], size: [5, 4, 71], stand: [18.07117, 59.32560], built: '1800' },
  { name: 'Oscarskyrkan', kind: 'Church', at: [18.09357, 59.33332], size: [65, 47, 74], stand: [18.09255, 59.33263], built: '1903', architect: 'Gustaf Hermansson' },
  { name: 'Prins Eugens Waldemarsudde', kind: 'Museum', at: [18.11475, 59.32026], size: [38, 48, 80], stand: [18.11380, 59.32039], built: '1905', architect: 'Ferdinand Boberg' },
  { name: 'Riddarholmskyrkan', kind: 'Church', at: [18.06458, 59.32467], size: [34, 63, 77], stand: [18.06327, 59.32516], built: 'About 1300' },
  { name: 'Riddarhuset', kind: 'Palace', at: [18.06543, 59.32611], size: [70, 58, 50], stand: [18.06663, 59.32583] },
  { name: 'Riksdagshuset', kind: 'Parliament', at: [18.06787, 59.32755], size: [104, 126, 62], stand: [18.06650, 59.32687], built: '1905', architect: 'Aron Johansson', also: 'Riksdagen' },
  { name: 'Riksidrottsmuseum och Polismuseet', kind: 'Museums', at: [18.11784, 59.33316], size: [143, 27, 7], stand: [18.11951, 59.33332] },
  { name: 'Rosendals slott', kind: 'Palace', at: [18.11718, 59.32893], size: [52, 14, 13], stand: [18.11688, 59.32866], built: '1820s', architect: 'Fredrik Blom' },
  { name: 'Sankt Eriks katolska domkyrka', kind: 'Cathedral', at: [18.07239, 59.31368], size: [52, 25, 76], stand: [18.07306, 59.31406], built: '1892', architect: 'Axel Gillberg' },
  { name: 'Sankt Johannes kyrka', kind: 'Church', at: [18.06470, 59.33935], size: [34, 60, 16], stand: [18.06372, 59.33868], built: '1890', architect: 'Carl Möller' },
  { name: 'Sankt Matteus kyrka', kind: 'Church', at: [18.04254, 59.34532], size: [37, 34, 64], stand: [18.04150, 59.34561], built: '1903', architect: 'Erik Lallerstedt' },
  { name: 'Scandic Grand Central', kind: 'Hotel', at: [18.05541, 59.33387], size: [52, 84, 63], stand: [18.05512, 59.33316] },
  { name: 'Seglora kyrka', kind: 'Church at Skansen', at: [18.10655, 59.32622], size: [31, 12, 16], stand: [18.10659, 59.32588], built: '1729' },
  { name: 'Sjöhistoriska museet', kind: 'Museum', at: [18.11589, 59.33252], size: [121, 44, 79], stand: [18.11591, 59.33170], built: '1938', architect: 'Ragnar Östberg' },
  { name: 'Skogaholms herrgård', kind: 'Manor at Skansen', at: [18.10472, 59.32558], size: [53, 61, 14], stand: [18.10567, 59.32556] },
  { name: 'Sofia kyrka', kind: 'Church', at: [18.08835, 59.31230], size: [36, 48, 75], stand: [18.08969, 59.31263], built: '1906', architect: 'Gustaf Hermansson' },
  { name: 'Solsångaren', kind: 'Statue', at: [18.07085, 59.32844], size: [17, 15, 0], stand: [18.07104, 59.32814], built: '1926' },
  { name: 'Spritmuseum', kind: 'Museum', at: [18.09389, 59.32712], size: [31, 46, 23], stand: [18.09433, 59.32674], also: 'Galärskjulen' },
  { name: 'Stadsmuseet', kind: 'Museum', at: [18.07106, 59.31971], size: [52, 45, 76], stand: [18.07178, 59.32013], also: 'Södra stadshuset, City Museum' },
  { name: 'Sthlm 01', kind: 'Office tower', at: [18.08334, 59.30115], size: [41, 49, 64], stand: [18.08293, 59.30036], built: '2020', also: 'Skrapan' },
  { name: 'Stockholm Waterfront', kind: 'Hotel and congress centre', at: [18.05588, 59.32955], size: [179, 71, 58], stand: [18.05771, 59.32870] },
  { name: 'Stockholms centralstation', kind: 'Railway station', at: [18.05771, 59.33001], size: [178, 144, 60], stand: [18.05768, 59.32872], built: '1871', architect: 'Adolf W. Edelsvärd', also: 'Central Station' },
  { name: 'Stockholms gamla observatorium', kind: 'Observatory', at: [18.05465, 59.34165], size: [57, 27, 89], stand: [18.05490, 59.34114], built: '1753', architect: 'Carl Hårleman' },
  { name: 'Stockholms moské', kind: 'Mosque', at: [18.07515, 59.31583], size: [26, 71, 76], stand: [18.07624, 59.31614], built: '2000', architect: 'Ferdinand Boberg', also: 'Mosque' },
  { name: 'Stockholms rådhus', kind: 'Courthouse', at: [18.04332, 59.33082], size: [56, 132, 15], stand: [18.04356, 59.32969], built: '1915', architect: 'Carl Westman', also: 'Town Hall' },
  { name: 'Stockholms slott', kind: 'Royal palace', at: [18.07155, 59.32677], size: [123, 229, 59], stand: [18.07376, 59.32747], built: '1754', architect: 'Nicodemus Tessin the Younger and Carl Hårleman', also: 'Kungliga slottet, Royal Palace' },
  { name: 'Stockholms stadion', kind: 'Stadium', at: [18.07898, 59.34527], size: [131, 265, 34], stand: [18.08092, 59.34644], built: '1912', architect: 'Torben Grut', also: 'Olympic Stadium, Olympiastadion' },
  { name: 'Stockholms stadsbibliotek', kind: 'Library', at: [18.05503, 59.34336], size: [78, 81, 66], stand: [18.05516, 59.34265], built: '1928', architect: 'Gunnar Asplund', also: 'City Library' },
  { name: 'Stockholms stadshus', kind: 'City hall', at: [18.05488, 59.32749], size: [83, 135, 82], stand: [18.05312, 59.32825], built: '1923', architect: 'Ragnar Östberg', also: 'Stadshuset, City Hall' },
  { name: 'Stockholms södra', kind: 'Railway station', at: [18.06420, 59.31406], size: [48, 59, 76], stand: [18.06509, 59.31365] },
  { name: 'Stockholmsmässan', kind: 'Exhibition centre', at: [18.01739, 59.27894], size: [336, 554, 47], stand: [18.01148, 59.27886] },
  { name: 'Stora Tullhuset', kind: 'Home of Fotografiska', at: [18.08574, 59.31789], size: [129, 19, 10], stand: [18.08735, 59.31758], architect: 'Ferdinand Boberg', also: 'Fotografiska' },
  { name: 'Stora synagogan', kind: 'Synagogue', at: [18.07376, 59.33170], size: [19, 37, 72], stand: [18.07453, 59.33187], built: '1870', architect: 'Fredrik Wilhelm Scholander' },
  { name: 'Storkyrkan', kind: 'Cathedral', at: [18.07038, 59.32577], size: [39, 65, 74], stand: [18.06882, 59.32584], built: 'About 1300' },
  { name: 'Söder Torn', kind: 'Tower block', at: [18.06967, 59.31500], size: [24, 24, 77], stand: [18.06840, 59.31495], built: '1997', architect: 'Henning Larsen', also: 'Haglunds pinne' },
  { name: 'Södra Teatern', kind: 'Theatre', at: [18.07431, 59.31843], size: [25, 43, 76], stand: [18.07525, 59.31851], built: '1859', architect: 'Johan Fredrik Åbom', also: 'Mosebacke' },
  { name: 'Tekniska museet', kind: 'Museum', at: [18.11784, 59.33245], size: [163, 117, 8], stand: [18.11646, 59.33335], built: '1936', architect: 'Ragnar Hjorth' },
  { name: 'Tessinska palatset', kind: 'Palace', at: [18.07289, 59.32562], size: [62, 43, 77], stand: [18.07306, 59.32509], built: 'About 1700', architect: 'Nicodemus Tessin the Younger' },
  { name: 'Tyska kyrkan', kind: 'Church', at: [18.07166, 59.32403], size: [35, 54, 48], stand: [18.07044, 59.32440], built: '1642', also: 'German Church' },
  { name: 'Vasamuseet', kind: 'Museum', at: [18.09185, 59.32808], size: [132, 165, 8], stand: [18.08999, 59.32839], built: '1990', also: 'Vasa Museum' },
  { name: 'Waldemarsudde, galleriet', kind: 'Art gallery', at: [18.11379, 59.32001], size: [37, 29, 2], stand: [18.11342, 59.32041] },
  { name: 'Waldemarsuddes oljekvarn', kind: 'Windmill', at: [18.11613, 59.32010], size: [13, 18, 78], stand: [18.11542, 59.32022] },
  { name: 'Wrangelska palatset', kind: 'Court of appeal', at: [18.06297, 59.32511], size: [58, 52, 77], stand: [18.06389, 59.32466], architect: 'Nicodemus Tessin the Elder', also: 'Svea hovrätt' },
];

/** The landmark's rectangle in local metres: `along` is the unit vector its width runs by. */
export interface LandmarkRect {
  centre: LocalPoint;
  along: LocalPoint;
  halfWidth: number;
  halfDepth: number;
}

export const lngLatOf = ([lng, lat]: readonly [number, number]): LngLat => ({ lng, lat });

export function landmarkRect({ at, size: [width, depth, turn] }: LandmarkPlace, origin: LngLat): LandmarkRect {
  const angle = (turn * Math.PI) / 180;
  return {
    centre: lngLatToLocal(origin, lngLatOf(at)),
    along: { x: Math.cos(angle), z: Math.sin(angle) },
    halfWidth: width / 2,
    halfDepth: depth / 2,
  };
}

/** Metres from a point to the rectangle, 0 inside it. */
export function distanceToRect({ x, z }: LocalPoint, { centre, along, halfWidth, halfDepth }: LandmarkRect): number {
  const dx = x - centre.x;
  const dz = z - centre.z;
  const u = Math.abs(dx * along.x + dz * along.z) - halfWidth;
  const v = Math.abs(dz * along.x - dx * along.z) - halfDepth;
  return Math.hypot(Math.max(0, u), Math.max(0, v));
}

/**
 * How far a model's middle may be from the place written down for it: metres, or this share
 * of its shorter side. A trade fair's halls are modelled in part, and the middle of the part
 * is 90 m from the middle of the whole.
 */
const SAME_LANDMARK = 25;
const SAME_LANDMARK_SHARE = 0.3;

/** The place a loaded model is, from the middle of its footprint, or null for one not listed. */
export function landmarkPlaceAt(centre: LocalPoint, origin: LngLat): LandmarkPlace | null {
  let best: LandmarkPlace | null = null;
  let nearest = Infinity;
  for (const place of LANDMARK_PLACES) {
    const at = lngLatToLocal(origin, lngLatOf(place.at));
    const distance = Math.hypot(at.x - centre.x, at.z - centre.z);
    const reach = Math.max(SAME_LANDMARK, Math.min(place.size[0], place.size[1]) * SAME_LANDMARK_SHARE);
    if (distance < reach && distance < nearest) {
      nearest = distance;
      best = place;
    }
  }
  return best;
}
