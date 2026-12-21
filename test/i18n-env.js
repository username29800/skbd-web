/* The display-language layer for tests that run browser scripts in a vm context: shared/i18n.js with every catalog,
   set to Korean (the language the greeter and witmed tests read their text in). Put `I18N` and `_t` into the context. */
const I18N = require('../shared/i18n.js');
require('../shared/i18n-pad.js');
require('../shared/i18n-witmed.js');
require('../shared/i18n-gas2.js');
I18N.set('ko');
module.exports = I18N;
module.exports.ctx = () => ({ I18N, _t: I18N.t });
