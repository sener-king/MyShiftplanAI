import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { TouchableOpacity } from 'react-native';

export function createHeaderNavOptions(router: ReturnType<typeof useRouter>) {
  return {
    headerShown: true as const,
    headerStyle: { backgroundColor: '#1d2027' },
    headerShadowVisible: false as const,
    headerTitle: '',
    headerLeft: function HeaderBackButton() {
      return (
        <TouchableOpacity onPress={() => router.back()} hitSlop={10}>
          <MaterialIcons name="arrow-back" size={24} color="#adc6ff" />
        </TouchableOpacity>
      );
    },
    headerRight: function HeaderHomeButton() {
      return (
        <TouchableOpacity onPress={() => router.replace('/')} hitSlop={10}>
          <MaterialIcons name="home" size={24} color="#adc6ff" />
        </TouchableOpacity>
      );
    },
  };
}
