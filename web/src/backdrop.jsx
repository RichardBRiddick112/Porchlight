// The pictures behind the pages: the household's own photo or a house at dusk, and a living room for a page about one room.
import house from './house.jpg';
import living from './living.jpg';

const ofHome = (home) => (home.home.photo ? `/photo.jpg?v=${home.home.photo}` : house);

export const Backdrop = ({ home }) => <div class="backdrop" aria-hidden="true"><img src={ofHome(home)} alt="" /></div>;
export const PagePicture = ({ home, room }) => <img class={`page-picture ${room ? 'is-room' : ''}`} src={room ? living : ofHome(home)} alt="" />;
