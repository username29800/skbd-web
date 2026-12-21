/* shared/i18n-gas2.js — gas2-mdl (greeter / authenticator screen service) catalog
 * Loaded after shared/i18n.js on the greeter (gas2/web/greeter.html).
 * Source language: Korean (the key is the Korean text of gas2/web/greeter.html and gas2/web/greeter.js; the colour
 * menu's mood names come from shared/ui.js). Columns: ja, en, es, fr, de, pt.
 * The first table is feature text (buttons, labels, messages: all six); the second is the one-line tips (primary
 * languages). Rows that other catalogs also have are repeated here word for word, because the
 * greeter loads no other catalog.
 */
'use strict';
(function (I18N) {
  if (!I18N) return;
  I18N.add({ name: 'i18n-gas2', src: 'ko', cols: ['ja', 'en', 'es', 'fr', 'de', 'pt'] }, {
    // the greeter's bar and card
    '소개': ['紹介', 'About', 'Acerca de', 'À propos', 'Über', 'Sobre'],
    '다크 모드': ['ダークモード', 'Dark mode', 'Modo oscuro', 'Mode sombre', 'Dunkler Modus', 'Modo escuro'],
    '라이트 모드로': ['ライトモードへ', 'Switch to light mode', 'Pasar a modo claro', 'Passer en mode clair', 'Zum hellen Modus', 'Mudar para o modo claro'],
    '다크 모드로': ['ダークモードへ', 'Switch to dark mode', 'Pasar a modo oscuro', 'Passer en mode sombre', 'Zum dunklen Modus', 'Mudar para o modo escuro'],
    '식별자': ['識別子', 'ID', 'Identificador', 'Identifiant', 'Kennung', 'Identificador'],
    '루트 인스턴스': ['ルートインスタンス', 'Root instance', 'Instancia raíz', 'Instance racine', 'Root-Instanz', 'Instância raiz'],
    '루트': ['ルート', 'root', 'raíz', 'racine', 'Root', 'raiz'],
    '비밀번호로 보호됨': ['パスワードで保護', 'Password protected', 'Protegida con contraseña', 'Protégée par mot de passe', 'Passwortgeschützt', 'Protegida por senha'],
    '비밀번호 없음': ['パスワードなし', 'No password', 'Sin contraseña', 'Sans mot de passe', 'Kein Passwort', 'Sem senha'],
    '비밀번호': ['パスワード', 'Password', 'Contraseña', 'Mot de passe', 'Passwort', 'Senha'],
    '들어가기': ['入る', 'Enter', 'Entrar', 'Entrer', 'Eintreten', 'Entrar'],
    '시작하기': ['はじめる', 'Start', 'Empezar', 'Commencer', 'Loslegen', 'Começar'],
    '다음 팁': ['次のヒント', 'Next tip', 'Siguiente consejo', 'Astuce suivante', 'Nächster Tipp', 'Próxima dica'],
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
    // the first root password (setup) and the login limit
    '새 비밀번호': ['新しいパスワード', 'New password', 'Nueva contraseña', 'Nouveau mot de passe', 'Neues Passwort', 'Nova senha'],
    '비밀번호 확인': ['パスワードの確認', 'Confirm password', 'Confirmar contraseña', 'Confirmer le mot de passe', 'Passwort bestätigen', 'Confirmar senha'],
    '비밀번호 정하기': ['パスワードを設定', 'Set password', 'Establecer contraseña', 'Définir le mot de passe', 'Passwort festlegen', 'Definir senha'],
    '비밀번호를 정해야 해요': ['パスワードの設定が必要', 'Password needed', 'Falta la contraseña', 'Mot de passe à définir', 'Passwort fehlt', 'Senha necessária'],
    '먼저 루트 인스턴스의 비밀번호를 정해 주세요. 정하기 전에는 sboard의 다른 기능을 쓸 수 없어요.': ['まずルートインスタンスのパスワードを設定してください。設定するまで sboard のほかの機能は使えません。', 'First set a password for the root instance. Until then, nothing else in sboard can be used.', 'Primero establece una contraseña para la instancia raíz. Hasta entonces no se puede usar ninguna otra función de sboard.', "Définissez d'abord un mot de passe pour l'instance racine. D'ici là, aucune autre fonction de sboard n'est utilisable.", 'Lege zuerst ein Passwort für die Root-Instanz fest. Bis dahin ist nichts anderes in sboard nutzbar.', 'Primeiro defina uma senha para a instância raiz. Até lá, nenhum outro recurso do sboard pode ser usado.'],
    '비밀번호는 {0}자 이상이어야 해요.': ['パスワードは {0} 文字以上にしてください。', 'The password needs at least {0} characters.', 'La contraseña necesita al menos {0} caracteres.', 'Le mot de passe doit faire au moins {0} caractères.', 'Das Passwort braucht mindestens {0} Zeichen.', 'A senha precisa de pelo menos {0} caracteres.'],
    '두 비밀번호가 서로 달라요.': ['2 つのパスワードが一致しません。', 'The two passwords do not match.', 'Las dos contraseñas no coinciden.', 'Les deux mots de passe ne correspondent pas.', 'Die beiden Passwörter stimmen nicht überein.', 'As duas senhas não coincidem.'],
    '{0}초 뒤에 다시 해 볼 수 있어요.': ['{0} 秒後にもう一度試せます。', 'You can try again in {0} s.', 'Puedes volver a intentarlo en {0} s.', 'Vous pourrez réessayer dans {0} s.', 'Neuer Versuch in {0} s möglich.', 'Você pode tentar de novo em {0} s.'],
    '로그인 시도가 너무 많아요. {0}초 뒤에 다시 해 볼 수 있어요.': ['ログインの試行が多すぎます。{0} 秒後にもう一度試せます。', 'Too many login attempts. You can try again in {0} s.', 'Demasiados intentos de inicio de sesión. Puedes volver a intentarlo en {0} s.', 'Trop de tentatives de connexion. Vous pourrez réessayer dans {0} s.', 'Zu viele Anmeldeversuche. Neuer Versuch in {0} s möglich.', 'Tentativas de login demais. Você pode tentar de novo em {0} s.'],
    '서버에 연결하지 못했어요.': ['サーバーに接続できませんでした。', 'Could not reach the server.', 'No se pudo conectar con el servidor.', 'Impossible de joindre le serveur.', 'Der Server ist nicht erreichbar.', 'Não foi possível conectar ao servidor.'],
    // the colour menu
    '라이트': ['ライト', 'Light', 'Claro', 'Clair', 'Hell', 'Claro'],
    '다크': ['ダーク', 'Dark', 'Oscuro', 'Sombre', 'Dunkel', 'Escuro'],
    '색 테마 고르기': ['色テーマを選ぶ', 'Choose a colour theme', 'Elegir un tema de color', 'Choisir un thème de couleurs', 'Farbthema wählen', 'Escolher um tema de cores'],
    // the sboard colour themes' moods (shared/ui.js), word for word as in the pad catalog
    '따뜻함': ['暖かさ', 'Warm', 'Cálido', 'Chaleur', 'Warm', 'Quente'],
    '시원함': ['涼しさ', 'Cool', 'Fresco', 'Fraîcheur', 'Kühl', 'Fresco'],
    '창작과 열정': ['創作と情熱', 'Creative', 'Creatividad y pasión', 'Création et passion', 'Kreativität und Leidenschaft', 'Criatividade e paixão'],
    '차분한 집중': ['落ち着いた集中', 'Calm focus', 'Concentración tranquila', 'Concentration calme', 'Ruhiger Fokus', 'Foco tranquilo'],
    '정갈함': ['すっきり', 'Clean', 'Limpio', 'Épuré', 'Klar', 'Limpo'],
  });

  I18N.add({ name: 'i18n-gas2-text', src: 'ko', cols: ['ja', 'en', 'es', 'fr', 'de', 'pt'] }, {
    // one-line tips
    '판서는 입력 패드에서 커밋한 뒤 플립하면 출력 화면에 나타나요.': ['板書は入力パッドでコミットしてからフリップすると出力画面に表示されます。', 'Board writing shows on the display once you commit it on the input pad and flip.', 'Lo escrito en la pizarra aparece en la pantalla de salida al confirmarlo en el panel de entrada y voltear.'],
    '/display를 프로젝터나 두 번째 모니터에 띄우면 출력 화면이 돼요.': ['/display をプロジェクターやセカンドモニターに映すと出力画面になります。', 'Open /display on a projector or a second monitor and it becomes the display.', 'Abre /display en un proyector o un segundo monitor y se convierte en la pantalla de salida.'],
    '/about에서 sboard 소개와 사용자 매뉴얼을 로그인 없이 볼 수 있어요.': ['/about では sboard の紹介とユーザーマニュアルをログインなしで見られます。', '/about shows the sboard introduction and user manual without signing in.', '/about muestra la presentación de sboard y el manual de usuario sin iniciar sesión.'],
    '패드의 FLIP 버튼을 길게 누르면 커밋하고 패드를 끝낼 수 있어요.': ['パッドの FLIP ボタンを長押しすると、コミットしてパッドを終了できます。', 'Hold the pad\'s FLIP button to commit and end the pad.', 'Mantén pulsado el botón FLIP del pad para confirmar y cerrar el pad.'],
    '/inst 주소로 들어가면 새 입력단 인스턴스가 만들어져요.': ['/inst を開くと新しい入力パッドのインスタンスが作られます。', 'Opening /inst creates a new instance of the input pad.', 'Al abrir /inst se crea una nueva instancia del pad de entrada.'],
    '오른쪽 위 🎨 버튼으로 이 화면의 색 테마를 바꿀 수 있어요.': ['右上の 🎨 ボタンでこの画面の色テーマを変えられます。', 'The 🎨 button at the top right changes the colour theme of this screen.', 'El botón 🎨 de arriba a la derecha cambia el tema de color de esta pantalla.'],
  });
})(typeof self !== 'undefined' ? self.I18N : typeof global !== 'undefined' ? global.I18N : null);
