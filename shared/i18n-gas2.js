/* shared/i18n-gas2.js — gas2-mdl (greeter / authenticator screen service) catalog
 * Loaded after shared/i18n.js on the greeter (gas2/web/greeter.html) and on wspc-web (its ⚙ greeter settings).
 * Source language: Korean (the key is the Korean text of gas2/web/greeter.html, gas2/web/greeter.js and the
 * greeter section of wspc/web/explorer.js). Columns: ja, en, es, fr, de, pt.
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
  });

  I18N.add({ name: 'i18n-gas2-text', src: 'ko', cols: ['ja', 'en', 'es', 'fr', 'de', 'pt'] }, {
    // the introduction panel
    '이 솔루션의 이름은 sboard (spaceboard)이다.': ['このソリューションの名前は sboard（spaceboard）です。', 'This solution is called sboard (spaceboard).', 'Esta solución se llama sboard (spaceboard).'],
    'spaceboard는 중/소규모 협업을 위한 협동 컴퓨팅 작업환경이다.': ['spaceboard は中小規模の協働のための協同コンピューティング作業環境です。', 'spaceboard is a cooperative computing workspace for small and medium-sized collaboration.', 'spaceboard es un entorno de trabajo de computación cooperativa para la colaboración a pequeña y mediana escala.'],
    '쉽게 말하면 공용 가상 컴퓨터이며, 엄밀히는 다음과 같다:': ['簡単に言えば共用の仮想コンピューターで、厳密には次のとおりです:', 'Put simply, it is a shared virtual computer; strictly speaking, it is:', 'Dicho de forma sencilla, es un ordenador virtual compartido; en sentido estricto, es:'],
    '필요한 대로 쓸 수 있는 여러 가지 환경을 제공하지만, 제공되는 앱은 거의 똑같다. 여러 가지 작업 환경을 원하는 대로 편리하게, 편안하게 넘나들 수 있다.': ['必要に応じて使える様々な環境を提供しますが、提供されるアプリはほとんど同じです。いくつもの作業環境を思いのままに、便利に、快適に行き来できます。', 'It offers several environments to use as you need, but the apps they provide are almost the same. You can move between the workspaces conveniently and comfortably, as you like.', 'Ofrece varios entornos para usar según lo necesites, pero las aplicaciones que incluyen son casi las mismas. Puedes pasar de un entorno de trabajo a otro como quieras, con comodidad y facilidad.'],
    '다음과 같은 환경을 제공한다.': ['次の環境を提供します。', 'It offers these environments.', 'Ofrece estos entornos.'],
    '웹 데스크탑': ['ウェブデスクトップ', 'Web desktop', 'Escritorio web'],
    '옛 데스크탑 환경을 모티브로 만들어진 자유도 높은 작업 환경': ['昔のデスクトップ環境をモチーフにした、自由度の高い作業環境', 'A free-form workspace modelled on classic desktop environments', 'Un entorno de trabajo muy libre inspirado en los escritorios clásicos'],
    '다양한 테마로 커스텀할 수 있는 생산성 중심의 유사 데스크탑 작업 환경': ['多彩なテーマでカスタマイズできる、生産性重視の擬似デスクトップ作業環境', 'A productivity-focused desktop-like workspace you can customise with many themes', 'Un entorno de trabajo tipo escritorio centrado en la productividad, personalizable con muchos temas'],
    '모던 대시보드': ['モダンダッシュボード', 'Modern dashboard', 'Panel moderno'],
    '다양한 색상 테마로 커스텀할 수 있는, 심미성 및 사용성 중심의 개인사용자용 유사 데스크탑 작업 환경': ['多彩な色テーマでカスタマイズできる、美しさと使いやすさを重視した個人ユーザー向けの擬似デスクトップ作業環境', 'A desktop-like workspace for individual users, focused on looks and ease of use, that you can customise with many colour themes', 'Un entorno de trabajo tipo escritorio para usuarios individuales, centrado en la estética y la facilidad de uso, personalizable con muchos temas de color'],
    '게임형 작업공간': ['ゲーム型ワークスペース', 'Game-style workspace', 'Espacio de trabajo tipo juego'],
    '2D 횡스크롤 방식의 게임형 UI로 작업 환경과 애플리케이션을 제공하는 작업 환경. 통상적인 업무보다 교류의 성격이 강한 맥락에서 사용하기 좋도록 설계됨.': ['2D 横スクロールのゲーム型 UI で作業環境とアプリケーションを提供する作業環境。通常の業務よりも交流の性格が強い場面で使いやすいように設計されています。', 'A workspace that offers its environment and applications through a 2D side-scrolling game-style UI. Designed for settings that are more about getting together than everyday work.', 'Un entorno de trabajo que ofrece su espacio y sus aplicaciones mediante una interfaz tipo juego de desplazamiento lateral en 2D. Diseñado para contextos más de encuentro que de trabajo cotidiano.'],
    '화이트보드': ['ホワイトボード', 'Whiteboard', 'Pizarra'],
    'sboard: 이 솔루션의 정수. 여러 명이 함께 작업할 수 있는 화이트보드이며, ‘손으로 직접 그리기 번거로운 멋진 것들’을 위한 강력한 기능을 제공함. 독특한 조작법을 가지고 있지만, 익숙해진다면 신속정확한 동작으로 생산성과 결과물의 수준을 향상시키도록 설계됨.': ['sboard: このソリューションの真髄。複数人で一緒に作業できるホワイトボードで、「手で直接描くのは面倒な素敵なもの」のための強力な機能を備えています。独特な操作方法がありますが、慣れれば素早く正確な操作で生産性と成果物の質を高められるよう設計されています。', 'sboard: the heart of this solution. A whiteboard many people can work on together, with powerful features for “the great things that are tedious to draw by hand”. It has its own way of working, but once you are used to it, its quick and precise moves are designed to raise your productivity and the quality of what you make.', 'sboard: la esencia de esta solución. Una pizarra en la que varias personas pueden trabajar juntas, con funciones potentes para “las cosas geniales que cuesta dibujar a mano”. Tiene un manejo propio, pero una vez que te acostumbras, sus movimientos rápidos y precisos están pensados para mejorar la productividad y la calidad del resultado.'],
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
