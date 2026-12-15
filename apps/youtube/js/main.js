function launchReturnApp(returnApp, returnOpt) {
  if (returnApp === 'Search') {
    var activity = new MozActivity({
      name: 'search',
      data: { keyword: '' }
    });
    activity.onsuccess = function () {
      //console.log ('launch search success');
    };
    activity.onerror = function () {
      console.error ('launch search failed');
    };
  } else if (returnOpt) {
    var activity = new MozActivity({
      name: 'pana_apps_launch',
      data: {
        productid: returnApp,
        arg : returnOpt
      }
    });
  }
  window.close();
}

function showMessage(opt) {
  var returnApp = null;
  var returnOpt = null;
  loadMessageText().then(function(msg) {
    window.alert(msg);
    if (opt && opt.source &&
        opt.source.data) {
      if (opt.source.data.returnApp) {
        returnApp = opt.source.data.returnApp;
      }
      if (opt.source.data.returnOpt) {
        returnOpt = opt.source.data.returnOpt;
      }
    }
    launchReturnApp(returnApp, returnOpt);
  });
}
function loadMessageText() {
  return new Promise(function(resolve, reject) {
    var serverURL = navigator.panaSystem.serverUrl.mhcXpanaHttps;
    var msgURL = serverURL + '/fxapp/data/youtube_comingsoon/resource/message_text.json';
    var msgText = "This App will be available soon";
    var lang = navigator.panaSystem.tvstore.get('languageForTranslation');
    var xhr = new XMLHttpRequest({mozSystem:true});
    xhr.onreadystatechange = function() {
      if (xhr.readyState == 4) {
        if (xhr.status == 200) {
          var msg;
          try {
            msg = JSON.parse(xhr.responseText);
          } catch(e){};
          if (msg && lang) {
            if (msg[lang]) {
              msgText = msg[lang];
            } else if (msg["default"]) {
              msgText = msg["default"];
            }
          }
          resolve(msgText);
        } else {
          // reject(msgText);
          resolve(msgText);
        }
      }
    };
    xhr.open("GET", msgURL, true);
    xhr.send();
  });
};

window.onload = function() {
  if (!navigator.mozHasPendingMessage('activity')) {
    showMessage();
  }
  navigator.mozSetMessageHandler('activity', showMessage);
};

