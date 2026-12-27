/**
 * HTML für WebView: schwarze Rechtecke auf JPEG-Basis (data URL).
 */

export type RedactBereich = {
  typ?: string;
  x_prozent: number;
  y_prozent: number;
  breite_prozent: number;
  hoehe_prozent: number;
};

export function buildRedactDocumentHtml(
  imageBase64: string,
  bereiche: RedactBereich[],
  sourceMime: 'image/jpeg' | 'image/png' = 'image/jpeg'
): string {
  const esc = imageBase64.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const bereicheJson = JSON.stringify(bereiche);
  const prefix = sourceMime === 'image/png' ? 'data:image/png;base64,' : 'data:image/jpeg;base64,';
  return [
    '<!DOCTYPE html><html><head><meta charset="utf-8"/></head><body style="margin:0">',
    '<canvas id="c"></canvas><script>',
    '(function(){',
    'var bereiche=' + bereicheJson + ';',
    "var src='" + prefix + esc + "';",
    'var img=new Image();',
    "img.onerror=function(){window.ReactNativeWebView.postMessage(JSON.stringify({err:'load'}));};",
    'img.onload=function(){',
    'var c=document.getElementById("c");',
    'c.width=img.naturalWidth;c.height=img.naturalHeight;',
    'var ctx=c.getContext("2d");',
    'ctx.drawImage(img,0,0);',
    'for(var i=0;i<bereiche.length;i++){',
    'var b=bereiche[i];',
    "ctx.fillStyle='#000';",
    'ctx.fillRect((b.x_prozent/100)*c.width,(b.y_prozent/100)*c.height,',
    '(b.breite_prozent/100)*c.width,(b.hoehe_prozent/100)*c.height);',
    '}',
    'var out=c.toDataURL("image/jpeg",0.88).split(",")[1];',
    'window.ReactNativeWebView.postMessage(JSON.stringify({ok:out}));',
    '};',
    'img.src=src;',
    '})();',
    '</script></body></html>',
  ].join('');
}
