import { Stack, useRouter } from 'expo-router';
import { createHeaderNavOptions } from '../../lib/headerNavOptions';

export default function Layout() {
  const router = useRouter();
  return (
    <Stack screenOptions={createHeaderNavOptions(router)}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
    </Stack>
  );
}