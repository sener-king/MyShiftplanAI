import { View, Text, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';

export default function ConflictsScreen() {
  const router = useRouter();

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: '#10131a',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <TouchableOpacity
        onPress={() => router.back()}
        style={{ position: 'absolute', top: 50, left: 20 }}
      >
        <Text style={{ color: '#adc6ff', fontSize: 16 }}>← Zurück</Text>
      </TouchableOpacity>
      <Text style={{ color: 'white', fontSize: 20 }}>Konflikte</Text>
      <Text style={{ color: '#8c909f', marginTop: 8 }}>Wird bald verfügbar</Text>
    </View>
  );
}
