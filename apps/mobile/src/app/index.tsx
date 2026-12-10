import { Redirect } from 'expo-router';
import { Screen, Loading } from '../components/ui';
import { useSession } from '../lib/session';

export default function Index() {
  const { status } = useSession();
  if (status === 'loading') {
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  }
  return <Redirect href={status === 'signedIn' ? '/home' : '/sign-in'} />;
}
