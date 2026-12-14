import caLogo from '../assets/ca-logo.jpg'

export default function CaLogo({ alt = 'CA India' }: { alt?: any }) {
  return <img src={caLogo} alt={alt} />
}
