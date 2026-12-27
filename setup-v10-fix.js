const fs = require('fs');
const path = require('path');
function writeFile(fp, content) {
  var fullPath = path.join(__dirname, fp);
  var dir = path.dirname(fullPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(fullPath, content.trim());
  console.log('Updated: ' + fp);
}

// ============================================================
// SETTINGS - mit eigene Schichten erstellen
// ============================================================
writeFile('app/(settings)/index.tsx', String.raw`import { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, TextInput, Alert, Modal } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';

var BUNDESLAENDER = [
  'Nordrhein-Westfalen','Bayern','Baden-Württemberg','Niedersachsen','Hessen',
  'Rheinland-Pfalz','Schleswig-Holstein','Hamburg','Berlin','Brandenburg',
  'Mecklenburg-Vorpommern','Sachsen','Sachsen-Anhalt','Thüringen','Bremen','Saarland'
];

var FARBEN = ['#90CAF9','#FFCC80','#B39DDB','#A5D6A7','#EF9A9A','#80DEEA','#F48FB1','#CE93D8','#FFF59D','#FFAB91','#80CBC4','#C5E1A5','#FFE082','#B0BEC5','#E6EE9C','#BCAAA4'];

export default function Settings() {
  const router = useRouter();
  var _tu = useState('30'); var tu = _tu[0]; var setTu = _tu[1];
  var _azv = useState('26'); var azv = _azv[0]; var setAzv = _azv[1];
  var _fn = useState('4'); var fn = _fn[0]; var setFn = _fn[1];
  var _minus = useState('48'); var minus = _minus[0]; var setMinus = _minus[1];
  var _bday = useState(''); var bday = _bday[0]; var setBday = _bday[1];
  var _hochzeit = useState(''); var hochzeit = _hochzeit[0]; var setHochzeit = _hochzeit[1];
  var _land = useState('Nordrhein-Westfalen'); var land = _land[0]; var setLand = _land[1];
  var _showLand = useState(false); var showLand = _showLand[0]; var setShowLand = _showLand[1];
  var _customShifts = useState([]); var customShifts = _customShifts[0]; var setCustomShifts = _customShifts[1];
  var _showAddShift = useState(false); var showAddShift = _showAddShift[0]; var setShowAddShift = _showAddShift[1];
  var _newName = useState(''); var newName = _newName[0]; var setNewName = _newName[1];
  var _newKuerzel = useState(''); var newKuerzel = _newKuerzel[0]; var setNewKuerzel = _newKuerzel[1];
  var _newStart = useState(''); var newStart = _newStart[0]; var setNewStart = _newStart[1];
  var _newEnd = useState(''); var newEnd = _newEnd[0]; var setNewEnd = _newEnd[1];
  var _newColor = useState('#90CAF9'); var newColor = _newColor[0]; var setNewColor = _newColor[1];

  useEffect(function(){ loadSettings(); }, []);

  async function loadSettings() {
    var raw = await AsyncStorage.getItem('@settings');
    if (raw) {
      var s = JSON.parse(raw);
      if(s.tu)setTu(String(s.tu)); if(s.azv)setAzv(String(s.azv));
      if(s.fn)setFn(String(s.fn)); if(s.minus)setMinus(String(s.minus));
      if(s.bday)setBday(s.bday); if(s.hochzeit)setHochzeit(s.hochzeit);
      if(s.land)setLand(s.land);
    }
    var cs = await AsyncStorage.getItem('@custom_shifts');
    if(cs) setCustomShifts(JSON.parse(cs));
  }

  async function saveSettings() {
    var settings = {tu:parseInt(tu)||30,azv:parseInt(azv)||0,fn:parseInt(fn)||0,minus:parseInt(minus)||0,bday:bday,hochzeit:hochzeit,land:land};
    await AsyncStorage.setItem('@settings', JSON.stringify(settings));
    Alert.alert('Gespeichert', 'Einstellungen wurden gespeichert.');
  }

  async function addCustomShift() {
    if(!newName||!newKuerzel){Alert.alert('Fehler','Name und Kürzel sind Pflicht');return}
    var shift = {id:'cs_'+Date.now(),name:newName,kuerzel:newKuerzel.toUpperCase(),start:newStart||'',end:newEnd||'',color:newColor};
    var updated = customShifts.concat([shift]);
    setCustomShifts(updated);
    await AsyncStorage.setItem('@custom_shifts', JSON.stringify(updated));
    setNewName('');setNewKuerzel('');setNewStart('');setNewEnd('');setNewColor('#90CAF9');
    setShowAddShift(false);
    Alert.alert('Schicht hinzugefügt', shift.name+' ('+shift.kuerzel+') wurde erstellt.');
  }

  async function deleteCustomShift(id) {
    Alert.alert('Schicht löschen?','Diese eigene Schicht wirklich entfernen?',[
      {text:'Abbrechen'},
      {text:'Löschen',style:'destructive',onPress:async function(){
        var updated = customShifts.filter(function(s){return s.id!==id});
        setCustomShifts(updated);
        await AsyncStorage.setItem('@custom_shifts', JSON.stringify(updated));
      }}
    ]);
  }

  return (
    <ScrollView style={s.c}>
      <Text style={s.title}>Einstellungen</Text>

      <View style={s.card}>
        <Text style={s.ct}>Urlaubskontingent</Text>
        <View style={s.row}><Text style={s.label}>Tarifurlaub (TU)</Text><TextInput value={tu} onChangeText={setTu} keyboardType="numeric" style={s.numInput}/><Text style={s.unit}>Tage</Text></View>
        <View style={s.row}><Text style={s.label}>AZV / Arbeitsfrei</Text><TextInput value={azv} onChangeText={setAzv} keyboardType="numeric" style={s.numInput}/><Text style={s.unit}>Tage</Text></View>
        <View style={s.row}><Text style={s.label}>Frei Nachtarbeit</Text><TextInput value={fn} onChangeText={setFn} keyboardType="numeric" style={s.numInput}/><Text style={s.unit}>Tage</Text></View>
        <View style={s.row}><Text style={s.label}>Minus-Stunden</Text><TextInput value={minus} onChangeText={setMinus} keyboardType="numeric" style={s.numInput}/><Text style={s.unit}>Std.</Text></View>
      </View>

      <View style={s.card}>
        <Text style={s.ct}>Eigene Schichten</Text>
        <Text style={s.hint}>Erstelle eigene Schichttypen die im Kalender verfügbar sind.</Text>
        {customShifts.map(function(cs){return(
          <View key={cs.id} style={s.shiftItem}>
            <View style={[s.shiftColor,{backgroundColor:cs.color}]}><Text style={s.shiftKuerzel}>{cs.kuerzel}</Text></View>
            <View style={{flex:1}}>
              <Text style={s.shiftName}>{cs.name}</Text>
              {cs.start?<Text style={s.shiftTime}>{cs.start} - {cs.end}</Text>:null}
            </View>
            <TouchableOpacity onPress={function(){deleteCustomShift(cs.id)}}><Text style={{color:'#D32F2F',fontSize:18}}>✕</Text></TouchableOpacity>
          </View>
        )})}
        <TouchableOpacity style={s.addShiftBtn} onPress={function(){setShowAddShift(true)}}>
          <Text style={s.addShiftBtnText}>+ Neue Schicht hinzufügen</Text>
        </TouchableOpacity>
      </View>

      <View style={s.card}>
        <Text style={s.ct}>Persönliche Termine</Text>
        <View style={s.fieldRow}><Text style={s.label}>Geburtstag</Text><TextInput value={bday} onChangeText={setBday} placeholder="TT.MM (z.B. 15.03)" style={s.dateInput}/></View>
        <View style={s.fieldRow}><Text style={s.label}>Hochzeitstag</Text><TextInput value={hochzeit} onChangeText={setHochzeit} placeholder="TT.MM (z.B. 22.07)" style={s.dateInput}/></View>
      </View>

      <View style={s.card}>
        <Text style={s.ct}>Bundesland / Region</Text>
        <TouchableOpacity style={s.landBtn} onPress={function(){setShowLand(true)}}>
          <Text style={s.landText}>{land}</Text>
          <Text style={s.landArrow}>auswählen ›</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity style={s.saveBtn} onPress={saveSettings}><Text style={s.saveBtnText}>Einstellungen speichern</Text></TouchableOpacity>

      <TouchableOpacity style={s.dangerBtn} onPress={function(){Alert.alert('Alle Daten löschen?','Schichtplan, Urlaube und Einstellungen werden gelöscht.',[{text:'Abbrechen'},{text:'Löschen',style:'destructive',onPress:async function(){await AsyncStorage.clear();router.replace('/')}}])}}>
        <Text style={s.dangerBtnText}>Alle Daten löschen</Text>
      </TouchableOpacity>

      <View style={{height:40}}/>

      <Modal visible={showLand} transparent animationType="slide">
        <View style={s.modalOverlay}>
          <View style={s.modalBox}>
            <Text style={s.modalTitle}>Bundesland wählen</Text>
            <ScrollView style={{maxHeight:400}}>
              {BUNDESLAENDER.map(function(bl){return(
                <TouchableOpacity key={bl} style={[s.landOption,land===bl&&s.landOptionActive]} onPress={function(){setLand(bl);setShowLand(false)}}>
                  <Text style={[s.landOptionText,land===bl&&{color:'#fff',fontWeight:'700'}]}>{bl}</Text>
                </TouchableOpacity>
              )})}
            </ScrollView>
            <TouchableOpacity style={s.modalClose} onPress={function(){setShowLand(false)}}><Text style={s.modalCloseText}>Abbrechen</Text></TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={showAddShift} transparent animationType="slide">
        <View style={s.modalOverlay}>
          <View style={s.modalBox}>
            <Text style={s.modalTitle}>Neue Schicht erstellen</Text>
            <View style={s.fieldRow}><Text style={s.label}>Name *</Text><TextInput value={newName} onChangeText={setNewName} placeholder="z.B. Zwischenschicht" style={s.dateInput}/></View>
            <View style={s.fieldRow}><Text style={s.label}>Kürzel * (max 4)</Text><TextInput value={newKuerzel} onChangeText={function(t){setNewKuerzel(t.slice(0,4))}} placeholder="z.B. ZW" style={s.dateInput}/></View>
            <View style={s.fieldRow}><Text style={s.label}>Startzeit</Text><TextInput value={newStart} onChangeText={setNewStart} placeholder="z.B. 10:00" style={s.dateInput}/></View>
            <View style={s.fieldRow}><Text style={s.label}>Endzeit</Text><TextInput value={newEnd} onChangeText={setNewEnd} placeholder="z.B. 18:00" style={s.dateInput}/></View>
            <Text style={[s.label,{marginTop:12}]}>Farbe wählen</Text>
            <View style={s.colorGrid}>
              {FARBEN.map(function(c){return(
                <TouchableOpacity key={c} style={[s.colorBtn,{backgroundColor:c},newColor===c&&s.colorBtnActive]} onPress={function(){setNewColor(c)}}/>
              )})}
            </View>
            <View style={{flexDirection:'row',gap:8,marginTop:16}}>
              <TouchableOpacity style={[s.modalClose,{flex:1}]} onPress={function(){setShowAddShift(false)}}><Text style={s.modalCloseText}>Abbrechen</Text></TouchableOpacity>
              <TouchableOpacity style={[s.saveBtn,{flex:1,marginTop:0}]} onPress={addCustomShift}><Text style={s.saveBtnText}>Speichern</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

var s = StyleSheet.create({
  c:{flex:1,padding:16,backgroundColor:'#FAFAFA'},
  title:{fontSize:24,fontWeight:'800',color:'#37474F',textAlign:'center',marginBottom:16},
  card:{backgroundColor:'#fff',borderRadius:12,padding:16,marginBottom:12,elevation:2},
  ct:{fontSize:16,fontWeight:'700',color:'#37474F',marginBottom:8},
  hint:{fontSize:12,color:'#888',marginBottom:12},
  row:{flexDirection:'row',alignItems:'center',paddingVertical:8,borderBottomWidth:1,borderBottomColor:'#f5f5f5'},
  fieldRow:{paddingVertical:8},
  label:{fontSize:14,flex:1,color:'#555'},
  numInput:{width:60,textAlign:'center',borderWidth:1,borderColor:'#ddd',borderRadius:8,padding:8,fontSize:16,fontWeight:'700',backgroundColor:'#f9f9f9'},
  dateInput:{borderWidth:1,borderColor:'#ddd',borderRadius:8,padding:10,fontSize:14,backgroundColor:'#f9f9f9',marginTop:4},
  unit:{fontSize:12,color:'#888',marginLeft:8,width:35},
  shiftItem:{flexDirection:'row',alignItems:'center',gap:10,paddingVertical:10,borderBottomWidth:1,borderBottomColor:'#f0f0f0'},
  shiftColor:{width:44,height:44,borderRadius:10,justifyContent:'center',alignItems:'center'},
  shiftKuerzel:{fontWeight:'800',fontSize:14,color:'#333'},
  shiftName:{fontSize:14,fontWeight:'600',color:'#37474F'},
  shiftTime:{fontSize:12,color:'#888'},
  addShiftBtn:{backgroundColor:'#E8F5E9',borderRadius:10,padding:14,alignItems:'center',marginTop:8,borderWidth:1,borderColor:'#A5D6A7',borderStyle:'dashed'},
  addShiftBtnText:{color:'#2E7D32',fontWeight:'700',fontSize:14},
  landBtn:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',backgroundColor:'#f5f5f5',borderRadius:10,padding:14},
  landText:{fontSize:15,fontWeight:'600',color:'#37474F'},
  landArrow:{fontSize:13,color:'#5C6BC0',fontWeight:'600'},
  saveBtn:{backgroundColor:'#2E7D32',borderRadius:12,padding:16,alignItems:'center',marginTop:8},
  saveBtnText:{color:'#fff',fontWeight:'700',fontSize:16},
  dangerBtn:{borderRadius:12,padding:14,alignItems:'center',marginTop:12,borderWidth:1,borderColor:'#D32F2F'},
  dangerBtnText:{color:'#D32F2F',fontWeight:'600',fontSize:14},
  modalOverlay:{flex:1,backgroundColor:'rgba(0,0,0,0.5)',justifyContent:'center',alignItems:'center'},
  modalBox:{backgroundColor:'#fff',borderRadius:16,padding:20,width:'90%',maxWidth:400,maxHeight:'80%'},
  modalTitle:{fontSize:20,fontWeight:'700',color:'#37474F',marginBottom:16},
  modalClose:{padding:12,borderRadius:10,borderWidth:1,borderColor:'#ddd',alignItems:'center'},
  modalCloseText:{fontSize:14,fontWeight:'600',color:'#666'},
  landOption:{padding:14,borderBottomWidth:1,borderBottomColor:'#f0f0f0',borderRadius:8},
  landOptionActive:{backgroundColor:'#2E7D32'},
  landOptionText:{fontSize:15,color:'#37474F'},
  colorGrid:{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:8},
  colorBtn:{width:36,height:36,borderRadius:18,borderWidth:2,borderColor:'transparent'},
  colorBtnActive:{borderColor:'#333',borderWidth:3},
});
`);

// ============================================================
// KALENDER - Fix: Umlaute, VM/NM entfernt, TU drin, eigene Schichten laden
// ============================================================
writeFile('app/(calendar)/year-view.tsx', String.raw`import { useState, useEffect, useCallback } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Alert, Modal } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useRouter } from 'expo-router';

var DEFAULT_SHIFTS = {
  F:{name:'Frühschicht',time:'06:00-14:00',color:'#90CAF9'},
  S:{name:'Spätschicht',time:'14:00-22:00',color:'#FFCC80'},
  N:{name:'Nachtschicht',time:'22:00-06:00',color:'#B39DDB'},
  AZV:{name:'Ausgleichstag',time:'Frei',color:'#A5D6A7'},
  FREE:{name:'Frei',time:'',color:'#EEEEEE'},
  WE:{name:'Wochenende',time:'',color:'#B0BEC5'},
  VACATION:{name:'Urlaub',time:'',color:'#81C784'},
  HOLIDAY:{name:'Feiertag',time:'',color:'#FFF59D'},
  MA:{name:'Mehrarbeit',time:'Variabel',color:'#EF9A9A'},
  BDAY:{name:'Geburtstag',time:'',color:'#F48FB1'},
  K:{name:'Krank',time:'',color:'#CE93D8'},
  TU:{name:'Tarifurlaub',time:'',color:'#C8E6C9'},
};

var MONTHS = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
var DAYS = ['Mo','Di','Mi','Do','Fr','Sa','So'];

export default function YearView() {
  const router = useRouter();
  var _m = useState(new Date().getMonth()); var month = _m[0]; var setMonth = _m[1];
  var _sel = useState(null); var selected = _sel[0]; var setSelected = _sel[1];
  var _plan = useState({}); var plan = _plan[0]; var setPlan = _plan[1];
  var _vacs = useState([]); var vacs = _vacs[0]; var setVacs = _vacs[1];
  var _modal = useState(false); var showModal = _modal[0]; var setShowModal = _modal[1];
  var _curShift = useState(''); var curShift = _curShift[0]; var setCurShift = _curShift[1];
  var _allShifts = useState(DEFAULT_SHIFTS); var allShifts = _allShifts[0]; var setAllShifts = _allShifts[1];

  useFocusEffect(useCallback(function(){loadAll()},[]));

  async function loadAll() {
    var r1 = await AsyncStorage.getItem('@shift_plan'); if(r1) setPlan(JSON.parse(r1));
    var r2 = await AsyncStorage.getItem('@vacations'); if(r2) setVacs(JSON.parse(r2));
    var r3 = await AsyncStorage.getItem('@custom_shifts');
    if(r3){
      var custom = JSON.parse(r3);
      var merged = Object.assign({}, DEFAULT_SHIFTS);
      custom.forEach(function(cs){ merged[cs.kuerzel] = {name:cs.name,time:cs.start&&cs.end?cs.start+'-'+cs.end:'',color:cs.color}; });
      setAllShifts(merged);
    }
  }

  function handleDayPress(dateKey) {
    if(selected===dateKey){setCurShift(plan[dateKey]||'FREE');setShowModal(true)}
    else setSelected(dateKey);
  }

  function handleShiftChange(newType) {
    if(!selected) return;
    var oldName = allShifts[curShift]?allShifts[curShift].name:curShift;
    var newName = allShifts[newType]?allShifts[newType].name:newType;
    Alert.alert('Schicht ändern?','Möchtest du am '+selected+' die Schicht von \"'+oldName+'\" auf \"'+newName+'\" ändern?\n\nDies beeinflusst deine Urlaubsplanung.',[
      {text:'Abbrechen',style:'cancel'},
      {text:'Ändern',style:'destructive',onPress:async function(){
        var newPlan = Object.assign({},plan);
        newPlan[selected]=newType;
        await AsyncStorage.setItem('@shift_plan',JSON.stringify(newPlan));
        setPlan(newPlan);
        setShowModal(false);
      }}
    ]);
  }

  var year=2026;
  var dim=new Date(year,month+1,0).getDate();
  var first=new Date(year,month,1).getDay();first=first===0?6:first-1;
  var cells=[];for(var i=0;i<first;i++)cells.push(null);for(var d=1;d<=dim;d++)cells.push(d);
  function pad(n){return n<10?'0'+n:''+n}
  function dateKey(day){return year+'-'+pad(month+1)+'-'+pad(day)}
  function getType(day){
    var key=dateKey(day);
    var isVac=vacs.some(function(v){return key>=v.startDate&&key<=v.endDate});
    if(isVac)return'VACATION';
    return plan[key]||'FREE';
  }

  var selInfo = selected ? plan[selected] : null;
  var selShift = selInfo ? allShifts[selInfo] : null;
  var selVac = selected ? vacs.find(function(v){return selected>=v.startDate&&selected<=v.endDate}) : null;

  return (
    <ScrollView style={s.c}>
      <Text style={s.title}>Kalender 2026</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:12,flexGrow:0}}>
        {MONTHS.map(function(m,i){return <TouchableOpacity key={i} onPress={function(){setMonth(i);setSelected(null)}} style={[s.mb,i===month&&s.mba]}><Text style={[s.mt,i===month&&{color:'#fff'}]}>{m.slice(0,3)}</Text></TouchableOpacity>})}
      </ScrollView>
      <TouchableOpacity style={s.addBtn} onPress={function(){router.push('/(vacation)/add')}}><Text style={s.addBtnText}>+ Urlaub hinzufügen</Text></TouchableOpacity>
      <Text style={s.mTitle}>{MONTHS[month]} {year}</Text>
      <View style={s.grid}>
        {DAYS.map(function(d){return <View key={d} style={s.dh}><Text style={s.dht}>{d}</Text></View>})}
        {cells.map(function(day,i){
          if(!day)return <View key={'e'+i} style={s.empty}/>;
          var type=getType(day);var info=allShifts[type];
          var bg=info?info.color:'#f5f5f5';var key=dateKey(day);var isSel=selected===key;
          return <TouchableOpacity key={i} style={[s.cell,{backgroundColor:bg},isSel&&s.cellSel]} onPress={function(){handleDayPress(key)}}>
            <Text style={[s.cd,{color:'#444'}]}>{day}</Text>
            <Text style={[s.cty,{color:'#666'}]}>{type==='VACATION'?'U':type==='HOLIDAY'?'FT':type}</Text>
          </TouchableOpacity>;
        })}
      </View>

      {selected&&(selShift||selVac)&&(
        <View style={s.detail}>
          <Text style={s.dd}>{parseInt(selected.split('-')[2])+'. '+MONTHS[month]+' '+year}</Text>
          {selVac&&<Text style={{fontSize:14,color:'#2E7D32',marginBottom:4}}>Urlaub: {selVac.title}</Text>}
          {selShift&&<View style={[s.ds,{backgroundColor:selShift.color}]}>
            <Text style={s.dst}>{selShift.name}</Text>
            {selShift.time?<Text style={s.dsTime}>{selShift.time}</Text>:null}
          </View>}
          <TouchableOpacity style={s.editBtn} onPress={function(){setCurShift(plan[selected]||'FREE');setShowModal(true)}}><Text style={s.editBtnText}>Schicht ändern</Text></TouchableOpacity>
        </View>
      )}

      <View style={s.legend}>
        {Object.entries(allShifts).map(function(e){return <View key={e[0]} style={s.li}><View style={[s.ld,{backgroundColor:e[1].color}]}/><Text style={s.ltt}>{e[1].name}</Text></View>})}
      </View>

      <Modal visible={showModal} transparent animationType="fade">
        <View style={s.modalOverlay}>
          <View style={s.modalBox}>
            <Text style={s.modalTitle}>Schicht ändern</Text>
            <Text style={{color:'#888',marginBottom:16}}>{selected}</Text>
            <ScrollView style={{maxHeight:400}}>
              <View style={s.shiftGrid}>
                {Object.keys(allShifts).map(function(key){var t=allShifts[key];return(
                  <TouchableOpacity key={key} style={[s.shiftBtn,{backgroundColor:t.color},curShift===key&&s.shiftBtnSel]} onPress={function(){handleShiftChange(key)}}>
                    <Text style={s.shiftKey}>{key}</Text>
                    <Text style={s.shiftName}>{t.name}</Text>
                  </TouchableOpacity>
                )})}
              </View>
            </ScrollView>
            <TouchableOpacity style={s.cancelBtn} onPress={function(){setShowModal(false)}}><Text style={s.cancelText}>Abbrechen</Text></TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

var s = StyleSheet.create({
  c:{flex:1,padding:16,backgroundColor:'#FAFAFA'},
  title:{fontSize:22,fontWeight:'700',textAlign:'center',color:'#37474F',marginBottom:12},
  mb:{paddingHorizontal:14,paddingVertical:8,borderRadius:16,backgroundColor:'#fff',marginRight:6,borderWidth:1,borderColor:'#e0e0e0'},
  mba:{backgroundColor:'#2E7D32',borderColor:'#2E7D32'},
  mt:{fontSize:13,fontWeight:'600',color:'#666'},
  addBtn:{backgroundColor:'#2E7D32',padding:14,borderRadius:10,alignItems:'center',marginBottom:8},
  addBtnText:{color:'#fff',fontWeight:'700',fontSize:15},
  mTitle:{fontSize:18,fontWeight:'700',marginBottom:10,color:'#37474F'},
  grid:{flexDirection:'row',flexWrap:'wrap'},
  dh:{width:'14.28%',alignItems:'center',paddingVertical:6},
  dht:{fontSize:12,fontWeight:'600',color:'#888'},
  empty:{width:'14.28%',height:50},
  cell:{width:'14.28%',height:50,justifyContent:'center',alignItems:'center',borderRadius:8,marginBottom:2},
  cellSel:{borderWidth:2,borderColor:'#2E7D32'},
  cd:{fontSize:13,fontWeight:'600'},cty:{fontSize:8,fontWeight:'700'},
  detail:{backgroundColor:'#fff',borderRadius:12,padding:16,marginTop:12,elevation:2},
  dd:{fontSize:16,fontWeight:'700',marginBottom:8,color:'#37474F'},
  ds:{borderRadius:8,padding:10,alignItems:'center'},
  dst:{color:'#444',fontWeight:'700',fontSize:14},dsTime:{color:'#666',fontSize:12,marginTop:2},
  editBtn:{marginTop:10,padding:10,borderRadius:8,borderWidth:1,borderColor:'#2E7D32',alignItems:'center'},
  editBtnText:{color:'#2E7D32',fontWeight:'600',fontSize:13},
  legend:{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:16,marginBottom:32,backgroundColor:'#fff',borderRadius:10,padding:12},
  li:{flexDirection:'row',alignItems:'center',gap:4},ld:{width:12,height:12,borderRadius:6},ltt:{fontSize:10,color:'#555'},
  modalOverlay:{flex:1,backgroundColor:'rgba(0,0,0,0.5)',justifyContent:'center',alignItems:'center'},
  modalBox:{backgroundColor:'#fff',borderRadius:16,padding:20,width:'92%',maxWidth:400},
  modalTitle:{fontSize:20,fontWeight:'700',color:'#37474F',marginBottom:4},
  shiftGrid:{flexDirection:'row',flexWrap:'wrap',gap:8,marginBottom:16},
  shiftBtn:{borderRadius:10,padding:10,width:'30%',alignItems:'center'},
  shiftBtnSel:{borderWidth:3,borderColor:'#2E7D32'},
  shiftKey:{fontSize:16,fontWeight:'800',color:'#333'},shiftName:{fontSize:9,color:'#555',marginTop:2},
  cancelBtn:{padding:14,borderRadius:10,borderWidth:1,borderColor:'#ddd',alignItems:'center',marginTop:8},
  cancelText:{fontSize:14,fontWeight:'600',color:'#666'},
});
`);

console.log('\n=== v10 Fix abgeschlossen! ===');
console.log('1. Einstellungen: Eigene Schichten erstellen (Name, Kürzel, Zeit, Farbe)');
console.log('2. Einstellungen: Bundesland scrollbare Liste (alle 16)');
console.log('3. Kalender: VM/NM entfernt, TU drin');
console.log('4. Kalender: Eigene Schichten erscheinen im Modal + Legende');
console.log('5. Kalender: Sicherheitsabfrage mit Umlauten');
console.log('6. Umlaute: Frühschicht, Spätschicht, löschen, ändern');
console.log('\nStarte: npx expo start --clear');
