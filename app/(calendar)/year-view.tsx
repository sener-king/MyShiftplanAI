import { useState, useCallback, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Alert, Modal } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useRouter } from 'expo-router';

var DEFAULT_SHIFTS = {
  F:{name:'Frühschicht',time:'06:00-14:00',color:'#90CAF9'},
  S:{name:'Spätschicht',time:'14:00-22:00',color:'#FFB74D'},
  N:{name:'Nachtschicht',time:'22:00-06:00',color:'#B39DDB'},
  MINUS:{name:'Minusstunden',time:'Abbau',color:'#FFCDD2'},
  PLUS:{name:'Plusstunden',time:'Aufbau',color:'#C8E6C9'},
  AZV:{name:'Ausgleichstag',time:'Frei',color:'#A5D6A7'},
  FREE:{name:'Frei',time:'',color:'#EEEEEE'},
  WE:{name:'Wochenende',time:'',color:'#78909C'},
  VACATION:{name:'Urlaub',time:'',color:'#81C784'},
  HOLIDAY:{name:'Feiertag',time:'',color:'#FFF59D'},
  MA:{name:'Mehrarbeit',time:'Variabel',color:'#EF9A9A'},
  BDAY:{name:'Geburtstag',time:'',color:'#F48FB1'},
  K:{name:'Krank',time:'',color:'#CE93D8'},
  TU:{name:'Tarifurlaub',time:'',color:'#C8E6C9'},
};
var HIDDEN_SHIFT_TYPES = ['VM','NM'];

var MONTHS = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
var DAYS = ['Mo','Di','Mi','Do','Fr','Sa','So'];
/** Nur Standard-Schichten im Modal (keine Custom-Kürzel). */
var SHIFT_MODAL_ROWS = [
  ['F','S','N','MINUS','PLUS'],
  ['AZV','FREE','WE','VACATION','HOLIDAY'],
  ['MA','BDAY','K','TU'],
];

export default function YearView() {
  const router = useRouter();
  var _m = useState(new Date().getMonth()); var month = _m[0]; var setMonth = _m[1];
  var _sel = useState(null); var selected = _sel[0]; var setSelected = _sel[1];
  var _plan = useState({}); var plan = _plan[0]; var setPlan = _plan[1];
  var _vacs = useState([]); var vacs = _vacs[0]; var setVacs = _vacs[1];
  var _modal = useState(false); var showModal = _modal[0]; var setShowModal = _modal[1];
  var _selectedShift = useState(null); var selectedShift = _selectedShift[0]; var setSelectedShift = _selectedShift[1];
  var _allShifts = useState(DEFAULT_SHIFTS); var allShifts = _allShifts[0]; var setAllShifts = _allShifts[1];

  useFocusEffect(useCallback(function(){loadAll()},[]));

  async function loadAll() {
    var r1 = await AsyncStorage.getItem('@shift_plan'); if(r1) setPlan(JSON.parse(r1));
    var r2 = await AsyncStorage.getItem('@vacations'); if(r2) setVacs(JSON.parse(r2));
    var r3 = await AsyncStorage.getItem('@custom_shifts');
    if(r3){
      var custom = JSON.parse(r3);
      var merged = Object.assign({}, DEFAULT_SHIFTS);
      custom.forEach(function(cs){
        if(!HIDDEN_SHIFT_TYPES.includes(cs.kuerzel)){
          merged[cs.kuerzel] = {name:cs.name,time:cs.start&&cs.end?cs.start+'-'+cs.end:'',color:cs.color};
        }
      });
      setAllShifts(merged);
    }
  }

  function resetEditor(closeModal) {
    setSelectedShift(null);
    if(closeModal) setShowModal(false);
  }

  function handleVacationProtection(dateKey, onConfirm) {
    var hit = vacs.find(function(v){return dateKey>=v.startDate&&dateKey<=v.endDate});
    if(!hit){onConfirm(); return;}
    Alert.alert(
      'Urlaub ändern/löschen?',
      'Am '+dateKey+' ist bereits Urlaub eingetragen. Möchtest du trotzdem fortfahren?',
      [
        { text:'Abbrechen', style:'cancel' },
        { text:'Weiter', style:'destructive', onPress:onConfirm }
      ]
    );
  }

  function onDatePress(dateKey) {
    setSelected(dateKey);
    setShowModal(true);
  }

  async function onSave() {
    if(!selectedShift || !selected) return;
    var newPlan = Object.assign({}, plan);
    newPlan[selected] = selectedShift;
    await AsyncStorage.setItem('@shift_plan',JSON.stringify(newPlan));
    setPlan(newPlan);
    resetEditor(true);
  }

  function onSaveWithVacationCheck() {
    if(!selectedShift || !selected) return;
    handleVacationProtection(selected, function(){ onSave(); });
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
  useEffect(function(){
    if(showModal) setSelectedShift(null);
  }, [showModal]);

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
          return <TouchableOpacity key={i} style={[s.cell,{backgroundColor:bg},isSel&&s.cellSel]} onPress={function(){onDatePress(key)}}>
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
          <TouchableOpacity style={s.editBtn} onPress={function(){setShowModal(true);}}><Text style={s.editBtnText}>Schicht ändern</Text></TouchableOpacity>
        </View>
      )}

      <View style={s.legend}>
        {Object.entries(allShifts).map(function(e){return <View key={e[0]} style={s.li}><View style={[s.ld,{backgroundColor:e[1].color}]}/><Text style={s.ltt}>{e[1].name}</Text></View>})}
      </View>

      <Modal visible={showModal} transparent animationType="slide" onRequestClose={function(){resetEditor(true);}}>
        <View style={s.modalOverlay} pointerEvents="box-none">
          <View style={s.modalBox}>
            <Text style={s.modalTitle}>Schicht auswählen</Text>
            {selected ? (
              <Text style={s.modalDateLine}>
                {parseInt(selected.split('-')[2],10)+'. '+MONTHS[parseInt(selected.split('-')[1],10)-1]+' '+selected.split('-')[0]}
              </Text>
            ) : null}
            <View style={s.shiftRows}>
              {SHIFT_MODAL_ROWS.map(function(row, ri){
                return (
                  <View key={'row-'+ri} style={s.shiftRow}>
                    {row.map(function(key){
                      var t = DEFAULT_SHIFTS[key];
                      if(!t) return null;
                      var active = selectedShift === key;
                      return (
                        <TouchableOpacity
                          key={key}
                          style={[
                            s.shiftChip,
                            {backgroundColor:t.color},
                            active && s.shiftChipActive,
                          ]}
                          onPress={function(){setSelectedShift(key);}}
                          activeOpacity={0.9}
                        >
                          {active ? <View style={s.shiftChipDim} pointerEvents="none" /> : null}
                          <Text style={[s.shiftChipKey, key.length > 4 && s.shiftChipKeySm]} numberOfLines={1}>
                            {key}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                );
              })}
            </View>
            <View style={s.modalActions}>
              <TouchableOpacity style={s.cancelBtn} onPress={function(){resetEditor(true);}}>
                <Text style={s.cancelText}>Abbrechen</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[s.saveBtn, !selectedShift && s.saveBtnDisabled]}
                disabled={!selectedShift}
                onPress={onSaveWithVacationCheck}
              >
                <Text style={s.saveText}>Speichern</Text>
              </TouchableOpacity>
            </View>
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
  modalOverlay:{flex:1,backgroundColor:'rgba(0,0,0,0.35)',justifyContent:'flex-end',alignItems:'center',paddingBottom:10},
  modalBox:{backgroundColor:'#fff',borderRadius:16,paddingHorizontal:16,paddingTop:18,paddingBottom:16,width:'94%',maxWidth:440},
  modalTitle:{fontSize:20,fontWeight:'700',color:'#37474F',marginBottom:6},
  modalDateLine:{fontSize:14,fontWeight:'600',color:'#607D8B',marginBottom:14},
  shiftRows:{marginBottom:8},
  shiftRow:{flexDirection:'row',gap:6,marginBottom:8},
  shiftChip:{flex:1,minHeight:44,borderRadius:10,alignItems:'center',justifyContent:'center',paddingHorizontal:4,borderWidth:3,borderColor:'transparent',overflow:'hidden',position:'relative'},
  shiftChipActive:{borderColor:'#1B5E20'},
  shiftChipDim:{...StyleSheet.absoluteFillObject,backgroundColor:'rgba(0,0,0,0.14)',borderRadius:7},
  shiftChipKey:{fontSize:13,fontWeight:'800',color:'#263238',textAlign:'center'},
  shiftChipKeySm:{fontSize:9,fontWeight:'800'},
  modalActions:{flexDirection:'row',gap:10,marginTop:12},
  cancelBtn:{padding:14,borderRadius:10,borderWidth:1,borderColor:'#BDBDBD',backgroundColor:'#EEEEEE',alignItems:'center',flex:1},
  cancelText:{fontSize:14,fontWeight:'600',color:'#616161'},
  saveBtn:{padding:14,borderRadius:10,backgroundColor:'#2E7D32',alignItems:'center',flex:1},
  saveBtnDisabled:{backgroundColor:'#BDBDBD',opacity:1},
  saveText:{fontSize:14,fontWeight:'700',color:'#fff'},
});