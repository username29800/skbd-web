/* shared/i18n-gas2.js — gas2-mdl (greeter / authenticator screen service) catalog
 * Loaded after shared/i18n.js on the greeter (gas2/web/greeter.html) and on wspc-web (its ⚙ greeter settings).
 * Source language: Korean (the key is the Korean text of gas2/web/greeter.html, gas2/web/greeter.js and the
 * greeter section of wspc/web/explorer.js; the theme menu's names come from shared/ui.js and wspc/web/wm.js). Columns: ja, en, es, fr, de, pt.
 * The first table is feature text (buttons, labels, messages: all six); the second is the introduction panel and the
 * one-line tips (primary languages). Rows that other catalogs also have are repeated here word for word, because the
 * greeter loads no other catalog.
 */
'use strict';
(function (I18N) {
  if (!I18N) return;
  I18N.add({ name: 'i18n-gas2', src: 'ko', cols: ['ja', 'en', 'es', 'fr', 'de', 'pt'] }, {
    // the greeter's bar and card
    '소개': ['紹介', 'About', 'Acerca de', 'À propos', 'Über', 'Sobre'],
    '소개 닫기': ['紹介を閉じる', 'Close the introduction', 'Cerrar la introducción', 'Fermer la présentation', 'Vorstellung schließen', 'Fechar a apresentação'],
    '다크 모드': ['ダークモード', 'Dark mode', 'Modo oscuro', 'Mode sombre', 'Dunkler Modus', 'Modo escuro'],
    '라이트 모드로': ['ライトモードへ', 'Switch to light mode', 'Pasar a modo claro', 'Passer en mode clair', 'Zum hellen Modus', 'Mudar para o modo claro'],
    '다크 모드로': ['ダークモードへ', 'Switch to dark mode', 'Pasar a modo oscuro', 'Passer en mode sombre', 'Zum dunklen Modus', 'Mudar para o modo escuro'],
    '플랫': ['フラット', 'Flat', 'Plano', 'Plat', 'Flach', 'Plano'],
    '모던': ['モダン', 'Modern', 'Moderno', 'Moderne', 'Modern', 'Moderno'],
    '테마 바꾸기: {0} 테마로': ['テーマを切り替え: {0} テーマへ', 'Switch theme: to the {0} theme', 'Cambiar de tema: al tema {0}', 'Changer de thème : vers le thème {0}', 'Design wechseln: zum Design {0}', 'Trocar de tema: para o tema {0}'],
    '식별자': ['識別子', 'ID', 'Identificador', 'Identifiant', 'Kennung', 'Identificador'],
    '루트 인스턴스': ['ルートインスタンス', 'Root instance', 'Instancia raíz', 'Instance racine', 'Root-Instanz', 'Instância raiz'],
    '루트': ['ルート', 'root', 'raíz', 'racine', 'Root', 'raiz'],
    '비밀번호로 보호됨': ['パスワードで保護', 'Password protected', 'Protegida con contraseña', 'Protégée par mot de passe', 'Passwortgeschützt', 'Protegida por senha'],
    '비밀번호 없음': ['パスワードなし', 'No password', 'Sin contraseña', 'Sans mot de passe', 'Kein Passwort', 'Sem senha'],
    '비밀번호': ['パスワード', 'Password', 'Contraseña', 'Mot de passe', 'Passwort', 'Senha'],
    '들어가기': ['入る', 'Enter', 'Entrar', 'Entrer', 'Eintreten', 'Entrar'],
    '시작하기': ['はじめる', 'Start', 'Empezar', 'Commencer', 'Loslegen', 'Começar'],
    '다음 팁': ['次のヒント', 'Next tip', 'Siguiente consejo', 'Astuce suivante', 'Nächster Tipp', 'Próxima dica'],
    'sboard 소개 페이지 열기': ['sboard の紹介ページを開く', 'Open the sboard about page', 'Abrir la página de sboard', 'Ouvrir la page de présentation de sboard', 'sboard-Infoseite öffnen', 'Abrir a página sobre o sboard'],
    // greetings
    '좋은 아침이에요.': ['おはようございます。', 'Good morning.', 'Buenos días.', 'Bonjour.', 'Guten Morgen.', 'Bom dia.'],
    '좋은 오후예요.': ['こんにちは。', 'Good afternoon.', 'Buenas tardes.', 'Bon après-midi.', 'Guten Tag.', 'Boa tarde.'],
    '좋은 저녁이에요.': ['こんばんは。', 'Good evening.', 'Buenas noches.', 'Bonsoir.', 'Guten Abend.', 'Boa noite.'],
    '늦은 시간까지 수고가 많아요.': ['遅くまでお疲れさまです。', 'Working late, thank you for your effort.', 'Trabajando hasta tarde, gracias por el esfuerzo.', 'Vous travaillez tard, merci pour vos efforts.', 'So spät noch bei der Arbeit, danke für den Einsatz.', 'Trabalhando até tarde, obrigado pelo esforço.'],
    // why a screen asks
    '출력 화면은 루트 인스턴스의 비밀번호로 잠겨 있어요.': ['出力画面はルートインスタンスのパスワードでロックされています。', 'The display is locked with the root instance password.', 'La pantalla de salida está bloqueada con la contraseña de la instancia raíz.', "L'écran d'affichage est verrouillé par le mot de passe de l'instance racine.", 'Die Anzeige ist mit dem Passwort der Root-Instanz gesperrt.', 'A tela de exibição está bloqueada com a senha da instância raiz.'],
    '세션 모드에서는 여기서 인스턴스를 만들려면 루트 인스턴스의 비밀번호가 필요해요.': ['セッションモードでは、ここでインスタンスを作るにはルートインスタンスのパスワードが必要です。', 'In session mode, creating an instance here needs the root instance password.', 'En modo sesión, crear una instancia aquí requiere la contraseña de la instancia raíz.', "En mode session, créer une instance ici demande le mot de passe de l'instance racine.", 'Im Sitzungsmodus braucht das Anlegen einer Instanz hier das Passwort der Root-Instanz.', 'No modo sessão, criar uma instância aqui exige a senha da instância raiz.'],
    // errors
    '비밀번호를 입력해 주세요.': ['パスワードを入力してください。', 'Please enter the password.', 'Introduce la contraseña.', 'Veuillez saisir le mot de passe.', 'Bitte das Passwort eingeben.', 'Digite a senha.'],
    '비밀번호가 맞지 않아요.': ['パスワードが違います。', 'That password is not right.', 'La contraseña no es correcta.', "Le mot de passe n'est pas correct.", 'Das Passwort stimmt nicht.', 'A senha não está correta.'],
    '이 인스턴스는 끝났어요.': ['このインスタンスは終了しました。', 'This instance has ended.', 'Esta instancia ha terminado.', 'Cette instance est terminée.', 'Diese Instanz ist beendet.', 'Esta instância foi encerrada.'],
    '들어가지 못했어요. 다시 해 주세요.': ['入れませんでした。もう一度お試しください。', 'Could not get in. Please try again.', 'No se pudo entrar. Inténtalo de nuevo.', "Impossible d'entrer. Veuillez réessayer.", 'Eintreten nicht möglich. Bitte erneut versuchen.', 'Não foi possível entrar. Tente de novo.'],
    '서버에 연결하지 못했어요.': ['サーバーに接続できませんでした。', 'Could not reach the server.', 'No se pudo conectar con el servidor.', 'Impossible de joindre le serveur.', 'Der Server ist nicht erreichbar.', 'Não foi possível conectar ao servidor.'],
    // wspc-web ⚙: the greeter section
    '로그온 화면 (gas2-mdl)': ['ログオン画面 (gas2-mdl)', 'Logon screen (gas2-mdl)', 'Pantalla de inicio de sesión (gas2-mdl)', "Écran d'ouverture de session (gas2-mdl)", 'Anmeldebildschirm (gas2-mdl)', 'Tela de logon (gas2-mdl)'],
    '기본 테마': ['既定のテーマ', 'Default theme', 'Tema predeterminado', 'Thème par défaut', 'Standarddesign', 'Tema padrão'],
    '모던 (뉴모피즘)': ['モダン（ニューモーフィズム）', 'Modern (neumorphism)', 'Moderno (neumorfismo)', 'Moderne (néomorphisme)', 'Modern (Neumorphismus)', 'Moderno (neumorfismo)'],
    '모던 테마의 모드': ['モダンテーマのモード', 'Mode of the modern theme', 'Modo del tema moderno', 'Mode du thème moderne', 'Modus des modernen Designs', 'Modo do tema moderno'],
    '모던 테마의 색 테마': ['モダンテーマの色テーマ', 'Colour theme of the modern theme', 'Tema de color del tema moderno', 'Thème de couleurs du thème moderne', 'Farbthema des modernen Designs', 'Tema de cores do tema moderno'],
    '시스템': ['システム', 'System', 'Sistema', 'Système', 'System', 'Sistema'],
    '라이트': ['ライト', 'Light', 'Claro', 'Clair', 'Hell', 'Claro'],
    '다크': ['ダーク', 'Dark', 'Oscuro', 'Sombre', 'Dunkel', 'Escuro'],
    '인사말': ['あいさつ', 'Greeting', 'Saludo', 'Message d’accueil', 'Begrüßung', 'Saudação'],
    '비우면 시간대에 맞는 인사': ['空欄なら時間帯に合ったあいさつ', 'Empty: a greeting for the time of day', 'Vacío: un saludo según la hora', "Vide : un message selon l'heure", 'Leer: Begrüßung nach Tageszeit', 'Vazio: uma saudação conforme a hora'],
    '한 줄 팁 보이기': ['一行ヒントを表示', 'Show one-line tips', 'Mostrar consejos de una línea', 'Afficher les astuces d’une ligne', 'Einzeilige Tipps zeigen', 'Mostrar dicas de uma linha'],
    '플랫 대시보드': ['フラットダッシュボード', 'Flat dashboard', 'Panel plano', 'Tableau de bord plat', 'Flaches Dashboard', 'Painel plano'],
    '저장': ['保存', 'Save', 'Guardar', 'Enregistrer', 'Speichern', 'Salvar'],
    '로그온 화면 열기': ['ログオン画面を開く', 'Open the logon screen', 'Abrir la pantalla de inicio de sesión', "Ouvrir l'écran d'ouverture de session", 'Anmeldebildschirm öffnen', 'Abrir a tela de logon'],
    '로그온 화면 설정을 저장했습니다': ['ログオン画面の設定を保存しました', 'Logon screen settings saved', 'Ajustes de la pantalla de inicio guardados', "Réglages de l'écran d'ouverture enregistrés", 'Einstellungen des Anmeldebildschirms gespeichert', 'Configurações da tela de logon salvas'],
    '색 테마 고르기': ['色テーマを選ぶ', 'Choose a colour theme', 'Elegir un tema de color', 'Choisir un thème de couleurs', 'Farbthema wählen', 'Escolher um tema de cores'],
    '플랫 대시보드 테마 고르기': ['フラットダッシュボードのテーマを選ぶ', 'Choose a flat dashboard theme', 'Elegir un tema del panel plano', 'Choisir un thème du tableau de bord plat', 'Design des flachen Dashboards wählen', 'Escolher um tema do painel plano'],
    '플랫 테마의 대시보드 테마': ['フラットテーマのダッシュボードテーマ', 'Dashboard theme of the flat theme', 'Tema de panel del tema plano', 'Thème de tableau de bord du thème plat', 'Dashboard-Design des flachen Designs', 'Tema de painel do tema plano'],
    // the theme menu: the sboard colour themes' moods (shared/ui.js) and the flat dashboard's themes and categories
    // (wspc/web/wm.js), word for word as in the pad and wspc-web catalogs
    '따뜻함': ['暖かさ', 'Warm', 'Cálido', 'Chaleur', 'Warm', 'Quente'],
    '시원함': ['涼しさ', 'Cool', 'Fresco', 'Fraîcheur', 'Kühl', 'Fresco'],
    '창작과 열정': ['創作と情熱', 'Creative', 'Creatividad y pasión', 'Création et passion', 'Kreativität und Leidenschaft', 'Criatividade e paixão'],
    '차분한 집중': ['落ち着いた集中', 'Calm focus', 'Concentración tranquila', 'Concentration calme', 'Ruhiger Fokus', 'Foco tranquilo'],
    '정갈함': ['すっきり', 'Clean', 'Limpio', 'Épuré', 'Klar', 'Limpo'],
    '금속': ['金属', 'Metal', 'Metal', 'Métal', 'Metall', 'Metal'],
    '가죽 표지 노란 노트': ['革表紙の黄色いノート', 'Yellow notepad in a leather cover', 'Bloc amarillo con tapa de cuero', 'Bloc jaune à couverture en cuir', 'Gelber Block mit Ledereinband', 'Bloco amarelo com capa de couro'],
    '투명한 유리': ['透明なガラス', 'Clear glass', 'Vidrio transparente', 'Verre transparent', 'Klares Glas', 'Vidro transparente'],
    '반투명한 유리': ['すりガラス', 'Frosted glass', 'Vidrio esmerilado', 'Verre dépoli', 'Milchglas', 'Vidro fosco'],
    '목제 테이블': ['木のテーブル', 'Wooden table', 'Mesa de madera', 'Table en bois', 'Holztisch', 'Mesa de madeira'],
    '흰 종이': ['白い紙', 'White paper', 'Papel blanco', 'Papier blanc', 'Weißes Papier', 'Papel branco'],
    '풀숲': ['草むら', 'Grass', 'Hierba', 'Herbe', 'Gras', 'Grama'],
    '다다미': ['畳', 'Tatami', 'Tatami', 'Tatami', 'Tatami', 'Tatame'],
    '판타지 숲': ['ファンタジーの森', 'Fantasy forest', 'Bosque de fantasía', 'Forêt féerique', 'Märchenwald', 'Floresta de fantasia'],
    '나무 집': ['木の家', 'Tree house', 'Casa del árbol', 'Maison dans l’arbre', 'Baumhaus', 'Casa na árvore'],
    '솜사탕·마시멜로': ['綿あめ・マシュマロ', 'Cotton candy & marshmallow', 'Algodón de azúcar y malvavisco', 'Barbe à papa et guimauve', 'Zuckerwatte & Marshmallow', 'Algodão-doce e marshmallow'],
    '산뜻한 방': ['すっきりした部屋', 'Fresh room', 'Habitación luminosa', 'Pièce claire', 'Helles Zimmer', 'Quarto claro'],
    '포근한 방': ['ほっこりした部屋', 'Cozy room', 'Habitación acogedora', 'Pièce douillette', 'Gemütliches Zimmer', 'Quarto aconchegante'],
    '우주·성운': ['宇宙・星雲', 'Space & nebula', 'Espacio y nebulosa', 'Espace et nébuleuse', 'Weltraum & Nebel', 'Espaço e nebulosa'],
    '저택 정원': ['屋敷の庭園', 'Manor garden', 'Jardín de la mansión', 'Jardin du manoir', 'Herrenhausgarten', 'Jardim da mansão'],
    '궁전': ['宮殿', 'Palace', 'Palacio', 'Palais', 'Palast', 'Palácio'],
    '궁전(실내)': ['宮殿（室内）', 'Palace (inside)', 'Palacio (interior)', 'Palais (intérieur)', 'Palast (innen)', 'Palácio (interior)'],
    '정장': ['スーツ', 'Suit', 'Traje', 'Costume', 'Anzug', 'Terno'],
    '식탁': ['食卓', 'Dining table', 'Mesa de comedor', 'Table à manger', 'Esstisch', 'Mesa de jantar'],
    '디저트 카페': ['デザートカフェ', 'Dessert café', 'Cafetería de postres', 'Café pâtisserie', 'Dessertcafé', 'Café de sobremesas'],
    '파인 다이닝': ['ファインダイニング', 'Fine dining', 'Alta cocina', 'Gastronomie', 'Fine Dining', 'Alta gastronomia'],
    '고귀한 데스크탑. 품격있는 테마.': ['高貴なデスクトップ。品格のあるテーマ。', 'A noble desktop. Themes with class.', 'Un escritorio noble. Temas con clase.', 'Un bureau noble. Des thèmes qui ont de la classe.', 'Ein edler Desktop. Designs mit Stil.', 'Uma área de trabalho nobre. Temas com classe.'],
    '남다른 데스크탑. 한 발 앞서나가는 테마.': ['ひと味違うデスクトップ。一歩先を行くテーマ。', 'A desktop unlike others. Themes a step ahead.', 'Un escritorio diferente. Temas un paso adelante.', 'Un bureau pas comme les autres. Des thèmes en avance.', 'Ein Desktop wie kein anderer. Designs einen Schritt voraus.', 'Uma área de trabalho diferente. Temas um passo à frente.'],
    '재미있는 디자인을 원한다면': ['楽しいデザインがお好みなら', 'If you want a playful design', 'Si quieres un diseño divertido', 'Pour un design amusant', 'Wenn Sie ein verspieltes Design möchten', 'Se você quer um design divertido'],
    '데스크탑 또한 사람 사는 곳.': ['デスクトップも人が暮らす場所。', 'A desktop is a place people live in, too.', 'El escritorio también es un lugar donde se vive.', 'Le bureau aussi est un lieu de vie.', 'Auch ein Desktop ist ein Ort zum Leben.', 'A área de trabalho também é um lugar onde se vive.'],
    '포근한 색깔. 포근한 데스크탑.': ['やさしい色。ほっこりデスクトップ。', 'Cozy colours. A cozy desktop.', 'Colores acogedores. Un escritorio acogedor.', 'Des couleurs douces. Un bureau douillet.', 'Gemütliche Farben. Ein gemütlicher Desktop.', 'Cores aconchegantes. Uma área de trabalho aconchegante.'],
    '깔끔. 시야에 들어오는 그 무엇보다도.': ['すっきり。視界に入る何よりも。', 'Clean. Cleaner than anything in sight.', 'Limpio. Más que cualquier cosa a la vista.', 'Net. Plus que tout ce qui est en vue.', 'Aufgeräumt. Mehr als alles, was ins Auge fällt.', 'Limpo. Mais do que qualquer coisa à vista.'],
    '반짝반짝 작은 별, 추억의 유리 테마': ['キラキラ光る小さな星、思い出のガラステーマ', 'Twinkle, twinkle: the glass themes we remember', 'Brilla, brilla, estrellita: los temas de cristal de antaño', 'Brille, brille, petite étoile : les thèmes de verre d’antan', 'Funkel, funkel, kleiner Stern: die Glas-Designs von damals', 'Brilha, brilha, estrelinha: os temas de vidro de outrora'],
    '구관이 명관, 스큐어모피즘의 자취': ['昔ながらが一番、スキューモーフィズムの名残', 'The old ones are the good ones: traces of skeuomorphism', 'Lo clásico nunca falla: huellas del esqueumorfismo', 'Les anciens ont du bon : traces du skeuomorphisme', 'Das Alte bewährt sich: Spuren des Skeuomorphismus', 'Os clássicos são os melhores: vestígios do esqueuomorfismo'],
  });

  I18N.add({ name: 'i18n-gas2-text', src: 'ko', cols: ['ja', 'en', 'es', 'fr', 'de', 'pt'] }, {
    // the introduction panel
    '이 솔루션의 이름은 sboard, 풀어 쓰면 spaceboard예요.': ['このソリューションの名前は sboard、略さずに書くと spaceboard です。', 'This solution is called sboard, short for spaceboard.', 'Esta solución se llama sboard, abreviatura de spaceboard.'],
    'spaceboard는 중소규모 팀이 함께 일하도록 만든 협동 컴퓨팅 작업 환경이에요.': ['spaceboard は中小規模のチームが一緒に働けるように作られた協同コンピューティング作業環境です。', 'spaceboard is a cooperative computing workspace built for small and medium-sized teams to work together.', 'spaceboard es un entorno de trabajo de computación cooperativa creado para que equipos pequeños y medianos trabajen juntos.'],
    '쉽게 말해 여럿이 함께 쓰는 공용 가상 컴퓨터이고, 정확히는 이렇게 정의해요.': ['簡単に言えばみんなで使う共用の仮想コンピューターで、正確には次のように定義しています。', 'Put simply, it is a shared virtual computer that many people use together. Precisely, it is defined like this.', 'Dicho de forma sencilla, es un ordenador virtual compartido que usan varias personas. En sentido estricto, se define así.'],
    '쓰임새에 맞게 고를 수 있는 작업 환경이 여러 가지지만, 어느 환경에서든 쓰는 앱은 거의 같아요. 그래서 원하는 환경을 자유롭게 오가며 편하게 일할 수 있어요.': ['用途に合わせて選べる作業環境がいくつもありますが、どの環境でも使うアプリはほとんど同じです。だから好きな環境を自由に行き来しながら快適に作業できます。', 'There are several workspaces to choose from for different uses, but the apps are almost the same in every one. So you can move freely between them and work comfortably.', 'Hay varios entornos de trabajo para elegir según el uso, pero las aplicaciones son casi las mismas en todos. Así puedes pasar de uno a otro con libertad y trabajar con comodidad.'],
    '이런 환경이 준비되어 있어요': ['次の環境が用意されています', 'These environments are ready for you', 'Estos entornos están listos para ti'],
    '웹 데스크탑': ['ウェブデスクトップ', 'Web desktop', 'Escritorio web'],
    '예전 데스크탑 환경을 본떠 만든, 자유도가 높은 작업 환경이에요.': ['昔のデスクトップ環境をもとに作った、自由度の高い作業環境です。', 'A free-form workspace modelled on classic desktop environments.', 'Un entorno de trabajo muy libre, inspirado en los escritorios clásicos.'],
    '생산성에 초점을 맞춘 데스크탑 같은 작업 환경이에요. 여러 테마로 원하는 대로 꾸밀 수 있어요.': ['生産性を重視したデスクトップのような作業環境です。多彩なテーマで好きなように整えられます。', 'A desktop-like workspace focused on productivity. You can style it as you like with many themes.', 'Un entorno de trabajo tipo escritorio centrado en la productividad. Puedes personalizarlo a tu gusto con muchos temas.'],
    '모던 대시보드': ['モダンダッシュボード', 'Modern dashboard', 'Panel moderno'],
    '보기 좋고 쓰기 편한 데 초점을 맞춘 개인용 데스크탑 같은 작업 환경이에요. 여러 색 테마로 꾸밀 수 있어요.': ['見た目の美しさと使いやすさを重視した、個人向けのデスクトップのような作業環境です。多彩な色テーマで整えられます。', 'A desktop-like workspace for individuals, focused on looking good and being easy to use. You can style it with many colour themes.', 'Un entorno de trabajo tipo escritorio para uso personal, centrado en la estética y la facilidad de uso. Puedes personalizarlo con muchos temas de color.'],
    '게임형 작업공간': ['ゲーム型ワークスペース', 'Game-style workspace', 'Espacio de trabajo tipo juego'],
    '2D 횡스크롤 게임 같은 화면에서 작업 환경과 앱을 쓰는 공간이에요. 평소 업무보다는 사람들과 어울리고 교류하는 자리에 잘 맞도록 설계했어요.': ['2D 横スクロールのゲームのような画面で作業環境とアプリを使う空間です。普段の業務よりも、人と集まって交流する場に合うように設計しました。', 'A space where you use the workspace and its apps through a 2D side-scrolling, game-like screen. It is designed for times that are more about getting together than everyday work.', 'Un espacio donde usas el entorno de trabajo y sus aplicaciones en una pantalla tipo juego de desplazamiento lateral en 2D. Está pensado para encuentros e intercambio más que para el trabajo cotidiano.'],
    '화이트보드': ['ホワイトボード', 'Whiteboard', 'Pizarra'],
    '이 솔루션의 정수인 sboard예요. 여러 사람이 함께 쓰는 화이트보드로, ‘손으로 직접 그리기는 번거로운 멋진 것들’을 위한 강력한 기능을 갖췄어요. 조작법이 독특하지만, 익숙해지면 빠르고 정확한 동작으로 더 높은 생산성과 더 좋은 결과물을 낼 수 있도록 설계했어요.': ['このソリューションの真髄、sboard です。複数人で一緒に使えるホワイトボードで、「手で直接描くのは面倒な素敵なもの」のための強力な機能を備えています。操作方法は独特ですが、慣れれば素早く正確な操作で、より高い生産性とより良い成果物につながるよう設計しました。', 'sboard, the heart of this solution. A whiteboard many people use together, with powerful features for “the great things that are tedious to draw by hand”. Its controls are unusual, but once you are used to them, quick and precise moves are designed to bring higher productivity and better results.', 'sboard, la esencia de esta solución. Una pizarra que usan varias personas a la vez, con funciones potentes para “las cosas geniales que cuesta dibujar a mano”. Su manejo es particular, pero una vez que te acostumbras, sus movimientos rápidos y precisos están pensados para lograr más productividad y mejores resultados.'],
    // one-line tips
    '판서는 입력 패드에서 커밋한 뒤 플립하면 출력 화면에 나타나요.': ['板書は入力パッドでコミットしてからフリップすると出力画面に表示されます。', 'Board writing shows on the display once you commit it on the input pad and flip.', 'Lo escrito en la pizarra aparece en la pantalla de salida al confirmarlo en el panel de entrada y voltear.'],
    '/display를 프로젝터나 두 번째 모니터에 띄우면 출력 화면이 돼요.': ['/display をプロジェクターやセカンドモニターに映すと出力画面になります。', 'Open /display on a projector or a second monitor and it becomes the display.', 'Abre /display en un proyector o un segundo monitor y se convierte en la pantalla de salida.'],
    '워크스페이스의 sboard 패드 앱으로 판서를 바로 열 수 있어요.': ['ワークスペースの sboard パッドアプリで板書をすぐに開けます。', 'The sboard pad app in the workspace opens board writing straight away.', 'La aplicación de panel sboard del espacio de trabajo abre la pizarra al instante.'],
    '캔버스 엔트리를 패드에서 고친 뒤 커밋하면 새 버전으로 저장돼요.': ['キャンバスエントリをパッドで修正してコミットすると、新しいバージョンとして保存されます。', 'Edit a canvas entry on the pad and commit, and it is saved as a new version.', 'Edita una entrada de lienzo en el panel y confírmala: se guarda como una nueva versión.'],
    '채팅 메시지에 판서 엔트리를 넣으면 캔버스 미리 보기가 그려져요.': ['チャットメッセージに板書エントリを入れると、キャンバスのプレビューが描かれます。', 'Put a board entry in a chat message and a canvas preview is drawn.', 'Pon una entrada de pizarra en un mensaje de chat y se dibuja una vista previa del lienzo.'],
    '엔트리의 History에서 이전 버전을 오갈 수 있어요.': ['エントリの History で以前のバージョンを行き来できます。', "An entry's History lets you move between earlier versions.", 'En el History de una entrada puedes moverte entre versiones anteriores.'],
    '웹 데스크탑, 플랫 대시보드, 모던 대시보드는 dash 패널의 허브 전환에서 오갈 수 있어요.': ['ウェブデスクトップ、フラットダッシュボード、モダンダッシュボードは dash パネルのハブ切り替えで行き来できます。', 'Switch between the web desktop, the flat dashboard and the modern dashboard from the hub switch in the dash panel.', 'Pasa del escritorio web al panel plano y al panel moderno con el cambio de hub del panel dash.'],
    '모던 대시보드의 ◐ 버튼에서 색 테마와 배경 화면을 바꿀 수 있어요.': ['モダンダッシュボードの ◐ ボタンで色テーマと壁紙を変えられます。', "The modern dashboard's ◐ button changes the colour theme and the wallpaper.", 'El botón ◐ del panel moderno cambia el tema de color y el fondo de pantalla.'],
    '/about에서 sboard 소개와 사용자 매뉴얼을 로그인 없이 볼 수 있어요.': ['/about では sboard の紹介とユーザーマニュアルをログインなしで見られます。', '/about shows the sboard introduction and user manual without signing in.', '/about muestra la presentación de sboard y el manual de usuario sin iniciar sesión.'],
    '오른쪽 위 ◧ 버튼으로 이 화면의 테마를 바꿀 수 있어요.': ['右上の ◧ ボタンでこの画面のテーマを変えられます。', 'The ◧ button at the top right changes the theme of this screen.', 'El botón ◧ de arriba a la derecha cambia el tema de esta pantalla.'],
    // wspc-web ⚙: the greeter section's note
    '이 인스턴스({0})에 들어올 때 보이는 화면입니다. 비밀번호가 있으면 비밀번호를 묻고, 없으면 브라우저를 새로 열 때마다 한 번 시작하기 버튼을 보여 줍니다. 화면의 버튼으로 바꾼 테마와 다크 모드는 그 브라우저에 따로 기억됩니다.': ['このインスタンス（{0}）に入るときの画面です。パスワードがあればパスワードを尋ね、なければブラウザーを新しく開くたびに一度「はじめる」ボタンを表示します。画面のボタンで変えたテーマとダークモードは、そのブラウザーに別に記憶されます。', 'The screen shown on entering this instance ({0}). With a password it asks for the password; without one it shows a Start button once each time the browser is opened. The theme and dark mode changed with the buttons on the screen are remembered separately in that browser.', 'La pantalla que se muestra al entrar en esta instancia ({0}). Con contraseña, la pide; sin ella, muestra un botón Empezar una vez cada vez que se abre el navegador. El tema y el modo oscuro cambiados con los botones de la pantalla se recuerdan aparte en ese navegador.'],
  });
})(typeof self !== 'undefined' ? self.I18N : typeof global !== 'undefined' ? global.I18N : null);
