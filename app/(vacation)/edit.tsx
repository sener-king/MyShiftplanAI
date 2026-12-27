import { View, Text, StyleSheet } from 'react-native';
export default function Screen() {
  return (
    <View style={s.c}><Text style={s.t}>Urlaub bearbeiten</Text><Text style={s.sub}>Wird bald implementiert</Text></View>
  );
}
const s = StyleSheet.create({ c:{flex:1,justifyContent:'center',alignItems:'center',backgroundColor:'#FAFAFA'}, t:{fontSize:22,fontWeight:'700',color:'#1565C0'}, sub:{fontSize:14,color:'#888',marginTop:8} });
